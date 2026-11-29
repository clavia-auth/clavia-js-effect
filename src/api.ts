import * as api from "@clavia-auth/core/api";
import { Config, Context, Effect, Layer, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";
import { HttpApiMiddleware } from "effect/http-api";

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
export class CurrentAccessToken extends Context.Service<CurrentAccessToken, AccessToken>()(
  "@clavia-auth/effect/CurrentAccessToken",
) {}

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
export class ClaviaVerifier extends Context.Service<ClaviaVerifier, api.Verifier>()(
  "@clavia-auth/effect/ClaviaVerifier",
) {
  /** The verifier, with the issuer from `CLAVIA_ISSUER` unless given. */
  static layer(options: ClaviaVerifierOptions): Layer.Layer<ClaviaVerifier, Config.ConfigError> {
    return Layer.effect(
      ClaviaVerifier,
      Effect.gen(function* () {
        const issuer = options.issuer ?? (yield* Config.String("CLAVIA_ISSUER"));

        return yield* Effect.try({
          try: () => api.createVerifier({ ...options, issuer }),
          catch: (error) => error,
        }).pipe(Effect.orDie);
      }),
    );
  }
}

const decodeAccessToken = Schema.decodeUnknownSync(AccessToken);

/**
 * Checks the request's access token with `@clavia-auth/core/api` (clavia's `docs/design/sdks.md` §5.6): credentials
 * from `Authorization` only, a JWT by the issuer's keys or an opaque token by introspection, the DPoP binding,
 * `aud` before any scope, then the scopes and the sign-in level asked for.
 *
 * @example
 * ```ts
 * const token = yield* verify(request, { scopes: ["read:reports"] }).pipe(
 *   Effect.catchTag("TokenRefused", (refused) => Effect.fail(refused.response())),
 * );
 * ```
 */
export const verify = (
  request: Request,
  options?: api.VerifyOptions,
): Effect.Effect<AccessToken, TokenRefused, ClaviaVerifier> =>
  Effect.flatMap(ClaviaVerifier, (verifier) =>
    Effect.tryPromise({ try: () => verifier.verify(request, options), catch: (error) => error }).pipe(
      Effect.map(decodeAccessToken),
      Effect.catch((error) => {
        const mapped = fromCore(error);

        return mapped?._tag === "TokenRefused" ? Effect.fail(mapped) : Effect.die(error);
      }),
    ),
  );

/** The middleware class of {@link ClaviaAuthentication.Service}: it provides {@link CurrentAccessToken}. */
export type ClaviaAuthenticationService<Self, Id extends string> = HttpApiMiddleware.ServiceClass<
  Self,
  Id,
  {
    requires: never;
    provides: CurrentAccessToken;
    error: never;
    clientError: never;
    requiredForClient: false;
    security: never;
  }
>;

/**
 * An `HttpApi` middleware that checks access tokens on `@clavia-auth/core/api`, and provides the accepted one to the
 * endpoint as {@link CurrentAccessToken}. A refusal is answered as the core renders it (its status, its
 * `WWW-Authenticate` challenge, `Cache-Control: no-store`), and the endpoint never runs: an API's error schema
 * cannot carry a challenge header, so the refusal is the response itself.
 *
 * One middleware class per set of requirements, since a DPoP proof is accepted once and the check cannot run twice.
 * `effect/http-api` is marked unstable by Effect: an Effect minor version may need an update of this package.
 *
 * @example
 * ```ts
 * import { ClaviaAuthentication, ClaviaVerifier, CurrentAccessToken } from "@clavia-auth/effect";
 *
 * class ReadReports extends ClaviaAuthentication.Service<ReadReports>()("ReadReports") {}
 *
 * const Api = HttpApi.make("reports").add(
 *   HttpApiGroup.make("reports")
 *     .add(HttpApiEndpoint.get("list", "/reports", { success: Schema.Array(Report) }))
 *     .middleware(ReadReports),
 * );
 *
 * const ReadReportsLive = ClaviaAuthentication.layer(ReadReports, { scopes: ["read:reports"] });
 * // provide ClaviaVerifier.layer({ audience, url, replayCache }) beneath it
 * ```
 */
export const ClaviaAuthentication = {
  /** A middleware class for one set of requirements: `class Admin extends ClaviaAuthentication.Service<Admin>()("Admin") {}`. */
  Service:
    <Self>() =>
    <const Id extends string>(id: Id): ClaviaAuthenticationService<Self, Id> =>
      HttpApiMiddleware.Service<Self, { provides: CurrentAccessToken }>()(id),

  /** The middleware of `service`: the token checked against `options` (scopes, `acr`, `maxAge`). */
  layer: <Self, Id extends string>(
    service: ClaviaAuthenticationService<Self, Id>,
    options?: api.VerifyOptions,
  ): Layer.Layer<Self, never, ClaviaVerifier> =>
    Layer.effect(
      service,
      Effect.map(
        ClaviaVerifier,
        (verifier): HttpApiMiddleware.HttpApiMiddleware<CurrentAccessToken, never, never> =>
          (endpoint) =>
            Effect.gen(function* () {
              const request = yield* HttpServerRequest.HttpServerRequest;
              const web = yield* Effect.orDie(HttpServerRequest.toWeb(request));
              const outcome = yield* verify(web, options).pipe(
                Effect.provideService(ClaviaVerifier, verifier),
                Effect.result,
              );

              // A refusal is the response: the endpoint never runs.
              return outcome._tag === "Failure"
                ? HttpServerResponse.fromWeb(outcome.failure.response())
                : yield* Effect.provideService(endpoint, CurrentAccessToken, outcome.success);
            }),
      ),
    ),
} as const;
