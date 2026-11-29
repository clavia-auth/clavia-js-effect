/**
 * `@clavia-auth/effect`: the Clavia SDK for Effect 4 applications, on `@clavia-auth/core`. A `ClaviaClient` service
 * from a `Layer` built from `Config`, the core's errors as `Data.TaggedError`s, claims decoded with `Schema`, and an
 * `HttpApi` middleware checking access tokens. No protocol logic lives here: every rule is the core's.
 *
 * It builds on `effect/http` and `effect/http-api`, which Effect marks unstable: an Effect minor version may need an
 * update of this package.
 *
 * @example
 * ```ts
 * import { ClaviaClient } from "@clavia-auth/effect";
 *
 * const program = Effect.gen(function* () {
 *   const clavia = yield* ClaviaClient;
 *   const session = yield* clavia.session;
 *   return session?.person.sub ?? null;
 * });
 * ```
 *
 * @module
 */

export {
  ClaviaClient,
  type ClaviaClientService,
  type ClaviaLayerOptions,
  currentSession,
  optionalSession,
} from "./client.js";
export { type ClaviaError, fromCore, ManagementError, SignInRefused, StepUpRequired, TokenRefused } from "./errors.js";
export { AccessToken, CurrentSession, Person } from "./schema.js";
export {
  ClaviaAuthentication,
  type ClaviaAuthenticationService,
  ClaviaVerifier,
  type ClaviaVerifierOptions,
  CurrentAccessToken,
  verify,
} from "./api.js";
