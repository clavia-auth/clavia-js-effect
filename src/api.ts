import * as api from "@clavia-auth/core/api";
import { HttpApiMiddleware, HttpServerRequest, HttpServerResponse } from "@effect/platform";
import { Config, type ConfigError, Context, Effect, Layer, Schema } from "effect";

import { fromCore, type TokenRefused } from "./errors.js";
import { AccessToken } from "./schema.js";

/**
 * The access token `ClaviaAuthentication` accepted for the request being served, decoded.
 *
 * @example
 * ```ts
 * const handler = Effect.gen(function* () {
 *   const token = yield* CurrentAccessToken;
 *   return { reader: token.sub, scopes: token.scopes };
 * });
 * ```
 */
export class CurrentAccessToken extends Context.Tag("@clavia-auth/effect/CurrentAccessToken")<
  CurrentAccessToken,
  AccessToken
>() {}

/** What `ClaviaVerifier.layer` takes: the core's `createVerifier` options, the issuer from `Config` by default. */
export interface ClaviaVerifierOptions extends Omit<api.VerifierOptions, "issuer"> {
  /** `CLAVIA_ISSUER` by default. */
  readonly issuer?: string | URL;
}

/**
 * The core's access-token verifier (`@clavia-auth/core/api`), as a service: what `ClaviaAuthentication` checks
 * tokens with.
 *
 * @example
 * ```ts
 * const VerifierLive = ClaviaVerifier.layer({
 *   audience: "https://reports.example.com",
 *   url: "https://reports.example.com",
 *   replayCache: redisReplayCache(redis),
 * });
 * ```
 */
export class ClaviaVerifier extends Context.Tag("@clavia-auth/effect/ClaviaVerifier")<ClaviaVerifier, api.Verifier>() {
  /** The verifier, with the issuer from `CLAVIA_ISSUER` unless given. */
  static layer(options: ClaviaVerifierOptions): Layer.Layer<ClaviaVerifier, ConfigError.ConfigError> {
    return Layer.effect(
      ClaviaVerifier,
      Effect.gen(function* () {
        const issuer = options.issuer ?? (yield* Config.string("CLAVIA_ISSUER"));

        return yield* Effect.try({
          try: () => api.createVerifier({ ...options, issuer }),
          catch: (error) => error,
        }).pipe(Effect.orDie);
      }),
    );
  }
}

/** A middleware tag made by {@link ClaviaAuthentication.Tag}: it provides the accepted token. */
export type ClaviaAuthenticationTag<Self> = Context.Tag<Self, HttpApiMiddleware.HttpApiMiddleware<AccessToken, never>>;

const decodeAccessToken = Schema.decodeUnknownSync(AccessToken);

/**
 * Checks the request's access token with `@clavia-auth/core/api` (clavia's `docs/design/sdks.md` §5.6): credentials
 * from `Authorization` only, a JWT by the issuer's keys or an opaque token by introspection, the DPoP binding,
 * `aud` before any scope, then the scopes and the sign-in level asked for.
 */
export const verify = (
  request: Request,
  options?: api.VerifyOptions,
): Effect.Effect<AccessToken, TokenRefused, ClaviaVerifier> =>
  Effect.flatMap(ClaviaVerifier, (verifier) =>
    Effect.tryPromise({ try: () => verifier.verify(request, options), catch: (error) => error }).pipe(
      Effect.map(decodeAccessToken),
      Effect.catchAll((error) => {
        const mapped = fromCore(error);

        return mapped?._tag === "TokenRefused" ? Effect.fail(mapped) : Effect.die(error);
      }),
    ),
  );

/**
 * An `HttpApi` middleware that checks access tokens on `@clavia-auth/core/api`, and puts the accepted one in the
 * context as {@link CurrentAccessToken}. A refusal is answered as the core renders it (its status, its
 * `WWW-Authenticate` challenge, `Cache-Control: no-store`) and never reaches the handler: an API's error schema
 * cannot carry a challenge header, so the refusal is the response itself.
 *
 * One tag per set of requirements, since a DPoP proof is accepted once and the check cannot run twice:
 *
 * @example
 * ```ts
 * import { ClaviaAuthentication, ClaviaVerifier, CurrentAccessToken } from "@clavia-auth/effect";
 *
 * class ReadReports extends ClaviaAuthentication.Tag<ReadReports>()("ReadReports") {}
 *
 * const Api = HttpApi.make("reports").add(
 *   HttpApiGroup.make("reports")
 *     .add(HttpApiEndpoint.get("list", "/reports").addSuccess(Schema.Array(Report)))
 *     .middleware(ReadReports),
 * );
 *
 * const ReadReportsLive = ClaviaAuthentication.layer(ReadReports, { scopes: ["read:reports"] });
 * // provide ClaviaVerifier.layer({ audience, url, replayCache }) beneath it
 * ```
 */
export const ClaviaAuthentication = {
  /** A middleware tag for one set of requirements: `class Admin extends ClaviaAuthentication.Tag<Admin>()("Admin") {}`. */
  Tag:
    <Self>() =>
    <const Name extends string>(name: Name) =>
      HttpApiMiddleware.Tag<Self>()(name, { provides: CurrentAccessToken }),

  /** The middleware of `tag`: the token checked against `options` (scopes, `acr`, `maxAge`). */
  layer: <Self>(
    tag: ClaviaAuthenticationTag<Self>,
    options?: api.VerifyOptions,
  ): Layer.Layer<Self, never, ClaviaVerifier> =>
    Layer.effect(
      tag,
      Effect.map(ClaviaVerifier, (verifier) =>
        Effect.gen(function* () {
          const request = yield* HttpServerRequest.HttpServerRequest;
          const web = yield* Effect.orDie(HttpServerRequest.toWeb(request));

          return yield* verify(web, options).pipe(
            Effect.provideService(ClaviaVerifier, verifier),
            // The refusal is the response: it short-circuits the API, as the platform answers a response defect.
            Effect.catchTag("TokenRefused", (refused) => Effect.die(HttpServerResponse.fromWeb(refused.response()))),
          );
        }),
      ),
    ),
} as const;
