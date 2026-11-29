import * as core from "@clavia-auth/core";
import type { ChallengeDetails } from "@clavia-auth/core/api";
import { Data } from "effect";

/**
 * Sign-in failed, or a refresh did (clavia's `docs/design/sdks.md` §2, *Errors*): the core's `SignInRefused`, as
 * an Effect error. `reason` says why; the issuer's own words never reach it.
 *
 * @example
 * ```ts
 * const token = clavia.accessToken.pipe(
 *   Effect.catchTag("SignInRefused", (error) => Effect.logWarning(`refresh failed: ${error.reason}`)),
 * );
 * ```
 */
export class SignInRefused extends Data.TaggedError("SignInRefused")<{
  readonly reason: core.SignInRefusal;
  /** The issuer's error code, when it sent one (`access_denied`), never its description. */
  readonly code: string | null;
  readonly message: string;
}> {}

/**
 * An API asked for a stronger sign-in (RFC 9470 §3): send the person to sign in again at the level it names.
 *
 * @example
 * ```ts
 * clavia.fetch("https://reports.example.com/api").pipe(
 *   Effect.catchTag("StepUpRequired", (error) => redirectTo(error.signInPath("/reports"))),
 * );
 * ```
 */
export class StepUpRequired extends Data.TaggedError("StepUpRequired")<{
  /** The `acr_values` the API asks for, or `null`. */
  readonly acrValues: string | null;
  /** The `max_age` it asks for, in seconds, or `null`. */
  readonly maxAge: number | null;
  readonly message: string;
}> {
  /** The sign-in path that asks for this level and comes back to `returnTo` (a local path). */
  signInPath(returnTo: string, base = "/auth"): string {
    return new core.StepUpRequired(this.acrValues, this.maxAge).signInPath(returnTo, base);
  }
}

/**
 * An access token an API refused (RFC 6750 §3, RFC 9449 §7, RFC 9470 §3): `response()` is the answer to send,
 * with its status, its `WWW-Authenticate` challenge and `Cache-Control: no-store`, as the core renders it.
 *
 * @example
 * ```ts
 * verify(request).pipe(Effect.catchTag("TokenRefused", (error) => Effect.succeed(error.response())));
 * ```
 */
export class TokenRefused extends Data.TaggedError("TokenRefused")<{
  readonly reason: core.TokenRefusal;
  readonly status: number;
  /** What the challenge names: its scheme, the scopes or level asked for, the API's metadata. */
  readonly details: ChallengeDetails;
  readonly message: string;
}> {
  /** The refusal to send: status, challenge, `no-store`, as the core renders it. */
  response(): Response {
    // Rebuilt from plain values: Effect may hand this error on behind a Proxy (inside a traced span), through which
    // the core's error cannot be called.
    return new core.TokenRefused(this.reason, this.details).response();
  }
}

/**
 * The Management API refused a call, or could not be reached: its RFC 9457 problem document.
 *
 * @example
 * ```ts
 * Effect.catchTag("ManagementError", (error) => Effect.succeed(error.status === 409 ? "taken" : "failed"));
 * ```
 */
export class ManagementError extends Data.TaggedError("ManagementError")<{
  readonly status: number | null;
  readonly type: string;
  readonly title: string;
  readonly detail: string | undefined;
  readonly errors: readonly { readonly detail: string; readonly pointer?: string; readonly parameter?: string }[];
  readonly retryAfter: number | null;
  readonly challenge: string | null;
  readonly message: string;
}> {}

/**
 * Every error the SDK raises on purpose, as Effect errors, one to one with the core's `ClaviaError` and with the
 * same `_tag`: `Effect.catchTag` and `Match.tag` are exhaustive over it.
 */
export type ClaviaError = SignInRefused | StepUpRequired | TokenRefused | ManagementError;

/** The core's error as its Effect counterpart, or `null` when `error` is none of the SDK's. */
export function fromCore(error: unknown): ClaviaError | null {
  if (core.isSignInRefused(error)) {
    return new SignInRefused({ reason: error.reason, code: error.code, message: error.message });
  }
  if (core.isStepUpRequired(error)) {
    return new StepUpRequired({ acrValues: error.acrValues, maxAge: error.maxAge, message: error.message });
  }
  if (core.isTokenRefused(error)) {
    return new TokenRefused({
      reason: error.reason,
      status: error.status,
      details: error.details,
      message: error.message,
    });
  }
  if (error instanceof core.ManagementError) {
    return new ManagementError({
      status: error.status,
      type: error.type,
      title: error.title,
      detail: error.detail,
      errors: error.errors,
      retryAfter: error.retryAfter,
      challenge: error.challenge,
      message: error.message,
    });
  }

  return null;
}
