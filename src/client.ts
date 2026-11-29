import * as core from "@clavia-auth/core";
import { HttpServerRequest, HttpServerResponse } from "@effect/platform";
import { Config, type ConfigError, Context, Effect, Layer, Option, Redacted, Schema } from "effect";

import { type ClaviaError, fromCore, type SignInRefused, type StepUpRequired } from "./errors.js";
import { CurrentSession } from "./schema.js";

/**
 * Clavia for the request being served: sign-in as a backend for frontend, on `@clavia-auth/core`. Every member
 * reads the current `HttpServerRequest` from the context, so a handler of an `HttpApi` or an `HttpRouter` uses it
 * as it is. The tokens never leave the server.
 */
export interface ClaviaClientService {
  /** The person signed in, their scopes and the application's data, or `null`. Never a token. */
  readonly session: Effect.Effect<CurrentSession | null, never, HttpServerRequest.HttpServerRequest>;
  /**
   * The session's access token, refreshed first within a minute of its expiry, or `null` when there is no session
   * or the issuer refused the refresh token (the session then ends). Refreshes are serialised: in this process by a
   * `Semaphore`, across processes by the store's lock. Server-side only: never send it to the browser.
   */
  readonly accessToken: Effect.Effect<string | null, SignInRefused, HttpServerRequest.HttpServerRequest>;
  /**
   * Calls an API with the session's access token (with a DPoP proof when `dpop` is on), or `null` without a
   * session. An API asking for a stronger sign-in fails with `StepUpRequired`. Interrupting the effect aborts the
   * call.
   */
  readonly fetch: (
    input: string | URL,
    init?: RequestInit,
  ) => Effect.Effect<Response | null, SignInRefused | StepUpRequired, HttpServerRequest.HttpServerRequest>;
  /**
   * Answers the routes under `routes.base` (`/auth/sign-in`, `/auth/callback`, `/auth/sign-out`,
   * `/auth/backchannel-logout`); `404` for anything else.
   */
  readonly handle: Effect.Effect<HttpServerResponse.HttpServerResponse, never, HttpServerRequest.HttpServerRequest>;
  /** Whether the request carries a session cookie, reading no store: a shortcut, `session` says the rest. */
  readonly hasSessionCookie: Effect.Effect<boolean, never, HttpServerRequest.HttpServerRequest>;
  /** The core's `Clavia`, for what takes a Fetch API `Request` directly. */
  readonly core: core.Clavia;
}

/** What `ClaviaClient.layer` takes: the core's options, every one optional but the stores in production. */
export interface ClaviaLayerOptions extends Partial<
  Omit<core.ClaviaOptions, "sessions" | "attempts" | "replayCache" | "clientSecret" | "sessionKey" | "issuer">
> {
  /** `CLAVIA_ISSUER` by default. */
  readonly issuer?: string | URL;
  /** `CLAVIA_CLIENT_SECRET` by default. */
  readonly clientSecret?: string | Redacted.Redacted;
  /** `CLAVIA_SESSION_KEY` by default (several, comma-separated, to rotate). */
  readonly sessionKey?: string | readonly string[] | Redacted.Redacted;
  /** Where sessions are kept: `redisSessionStore(redis)` in production; in memory otherwise, by default. */
  readonly sessions?: core.SessionStore;
  /** Where sign-in attempts are kept: `redisAttemptStore(redis)` in production; in memory otherwise. */
  readonly attempts?: core.AttemptStore;
  /** Where back-channel logout tokens are remembered: `redisReplayCache(redis)` in production; in memory otherwise. */
  readonly replayCache?: core.ReplayCache;
}

/**
 * The Clavia service: sign-in, the session, the access token and API calls, on `@clavia-auth/core`, for an Effect
 * application (clavia's `docs/design/sdks.md` §6, *@clavia-auth/effect*).
 *
 * @example
 * ```ts
 * import { ClaviaClient } from "@clavia-auth/effect";
 * import { redisAttemptStore, redisReplayCache, redisSessionStore } from "@clavia-auth/core/redis";
 *
 * // issuer, client and session key from Config (CLAVIA_ISSUER, CLAVIA_CLIENT_ID, …)
 * const ClaviaLive = ClaviaClient.layer({
 *   sessions: redisSessionStore(redis),
 *   attempts: redisAttemptStore(redis),
 *   replayCache: redisReplayCache(redis),
 * });
 *
 * const report = Effect.gen(function* () {
 *   const clavia = yield* ClaviaClient;
 *   const token = yield* clavia.accessToken; // fails with SignInRefused, typed
 *   return token;
 * });
 * ```
 */
export class ClaviaClient extends Context.Tag("@clavia-auth/effect/ClaviaClient")<ClaviaClient, ClaviaClientService>() {
  /**
   * The service from `Config` (`CLAVIA_ISSUER`, `CLAVIA_CLIENT_ID`, `CLAVIA_CLIENT_SECRET`, `CLAVIA_APP_URL`,
   * `CLAVIA_SESSION_KEY`, the secrets read as `Config.redacted`), each overridden by an option. Without stores, they
   * are kept in memory: for development only, refused when `NODE_ENV` is `production`.
   */
  static layer(options: ClaviaLayerOptions = {}): Layer.Layer<ClaviaClient, ConfigError.ConfigError> {
    return Layer.effect(ClaviaClient, Effect.map(fromConfig(options), make));
  }

  /** The service over a `Clavia` made elsewhere (`createClavia` from `@clavia-auth/core`). */
  static make(clavia: core.Clavia): ClaviaClientService {
    return make(clavia);
  }
}

function fromConfig(options: ClaviaLayerOptions): Effect.Effect<core.Clavia, ConfigError.ConfigError> {
  return Effect.gen(function* () {
    const given = <A>(value: A | undefined, config: Config.Config<A>) =>
      value === undefined ? config : Config.succeed(value);
    const issuer = yield* given(options.issuer, Config.string("CLAVIA_ISSUER"));
    const clientId = yield* given(options.clientId, Config.string("CLAVIA_CLIENT_ID"));
    const appUrl = yield* given(options.appUrl, Config.string("CLAVIA_APP_URL"));
    const clientSecret = yield* given(
      options.clientSecret === undefined ? undefined : revealed(options.clientSecret),
      Config.map(Config.redacted("CLAVIA_CLIENT_SECRET"), Redacted.value),
    );
    const sessionKey = yield* given(
      options.sessionKey === undefined ? undefined : revealedKeys(options.sessionKey),
      Config.map(Config.redacted("CLAVIA_SESSION_KEY"), (key) => revealedKeys(key)),
    );
    const production = (yield* Config.string("NODE_ENV").pipe(Config.withDefault("development"))) === "production";
    const memory = { production };

    return yield* Effect.try({
      try: () =>
        core.createClavia({
          ...options,
          issuer,
          clientId,
          appUrl,
          clientSecret,
          sessionKey,
          sessions: options.sessions ?? core.memorySessionStore(memory),
          attempts: options.attempts ?? core.memoryAttemptStore(memory),
          replayCache: options.replayCache ?? core.memoryReplayCache(memory),
        }),
      // A wrong option, or an in-memory store in production: the application cannot start, and says why.
      catch: (error) => error,
    }).pipe(Effect.orDie);
  });
}

function revealed(value: string | Redacted.Redacted): string {
  return typeof value === "string" ? value : Redacted.value(value);
}

function revealedKeys(value: string | readonly string[] | Redacted.Redacted): readonly string[] {
  if (typeof value !== "string" && !Redacted.isRedacted(value)) {
    return value;
  }

  return revealed(value)
    .split(",")
    .map((key) => key.trim())
    .filter((key) => key !== "");
}

function make(clavia: core.Clavia): ClaviaClientService {
  const decodeSession = Schema.decodeUnknownSync(CurrentSession);
  const serialised = keyedSemaphore();

  return {
    session: Effect.flatMap(webRequest, (request) =>
      call(() => clavia.session(request), [] as const).pipe(
        Effect.map((session) => (session === null ? null : decodeSession(session))),
      ),
    ),
    accessToken: Effect.flatMap(webRequest, (request) =>
      serialised(
        request,
        call(() => clavia.accessToken(request), ["SignInRefused"] as const),
      ),
    ),
    // The token first, under the permit (a refresh, if one is due, happens there, once); then the call itself,
    // outside it, so a browser's API calls still run side by side.
    fetch: (input, init) =>
      Effect.flatMap(webRequest, (request) =>
        serialised(
          request,
          call(() => clavia.accessToken(request), ["SignInRefused"] as const),
        ).pipe(
          Effect.flatMap((token) =>
            token === null
              ? Effect.succeed(null)
              : call((signal) => clavia.fetch(request, input, { ...init, signal: init?.signal ?? signal }), [
                  "SignInRefused",
                  "StepUpRequired",
                ] as const),
          ),
        ),
      ),
    handle: Effect.flatMap(webRequest, (request) =>
      call(() => clavia.handle(request), [] as const).pipe(Effect.map(HttpServerResponse.fromWeb)),
    ),
    hasSessionCookie: Effect.map(webRequest, (request) => clavia.hasSessionCookie(request)),
    core: clavia,
  };
}

/** The request being served, as the Fetch API `Request` the core takes. */
const webRequest: Effect.Effect<Request, never, HttpServerRequest.HttpServerRequest> = Effect.flatMap(
  HttpServerRequest.HttpServerRequest,
  (request) => Effect.orDie(HttpServerRequest.toWeb(request)),
);

/**
 * A call to the core: its own errors become their Effect counterparts in the error channel, restricted to the
 * tags this call can raise; anything else (a store down, a bug) is a defect. `signal` aborts when the effect is
 * interrupted.
 */
function call<A, const Tags extends readonly ClaviaError["_tag"][]>(
  work: (signal: AbortSignal) => Promise<A>,
  tags: Tags,
): Effect.Effect<A, Extract<ClaviaError, { readonly _tag: Tags[number] }>> {
  return Effect.tryPromise({ try: work, catch: (error) => error }).pipe(
    Effect.catchAll((error) => {
      const mapped = fromCore(error);

      return mapped !== null && (tags as readonly string[]).includes(mapped._tag)
        ? Effect.fail(mapped as Extract<ClaviaError, { readonly _tag: Tags[number] }>)
        : Effect.die(error);
    }),
  );
}

/**
 * One permit per browser in this process: requests carrying the same cookies wait for one another before the
 * core's refresh, so of twenty server fibres asking at once, one refreshes and the others read its tokens, instead
 * of twenty polling the store's lock. The store's lock still serialises processes, and the core reads the session
 * again under it, so two keys for one session (other cookies differing) cost a wait, never a replay. The core's
 * cookie names are its own: the whole `Cookie` header is the key.
 */
function keyedSemaphore() {
  const permits = new Map<string, { readonly semaphore: Effect.Semaphore; users: number }>();

  return <A, E, R>(request: Request, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> => {
    const key = request.headers.get("Cookie");
    if (key === null || key === "") {
      return effect;
    }

    return Effect.acquireUseRelease(
      Effect.sync(() => {
        const entry = permits.get(key) ?? { semaphore: Effect.unsafeMakeSemaphore(1), users: 0 };
        entry.users += 1;
        permits.set(key, entry);

        return entry;
      }),
      (entry) => entry.semaphore.withPermits(1)(effect),
      (entry) =>
        Effect.sync(() => {
          entry.users -= 1;
          if (entry.users === 0) {
            permits.delete(key);
          }
        }),
    );
  };
}

/**
 * The person signed in on the request being served, or `null`.
 *
 * @example
 * ```ts
 * const page = Effect.gen(function* () {
 *   const session = yield* currentSession;
 *   return session === null ? "signed out" : `Hello, ${session.person.name ?? session.person.sub}`;
 * });
 * ```
 */
export const currentSession: Effect.Effect<
  CurrentSession | null,
  never,
  ClaviaClient | HttpServerRequest.HttpServerRequest
> = Effect.flatMap(ClaviaClient, (clavia) => clavia.session);

/**
 * The person signed in, or `Option.none()`: `Option` for code that prefers it to `null`.
 *
 * @example
 * ```ts
 * const name = Effect.map(optionalSession, Option.map((session) => session.person.sub));
 * ```
 */
export const optionalSession: Effect.Effect<
  Option.Option<CurrentSession>,
  never,
  ClaviaClient | HttpServerRequest.HttpServerRequest
> = Effect.map(currentSession, Option.fromNullable);
