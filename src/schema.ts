import { Schema } from "effect";

/**
 * Who signed in, as userinfo describes them (OpenID Connect Core §5.1): the core's `Person`, decoded.
 *
 * @example
 * ```ts
 * const person: typeof Person.Type = session.person;
 * ```
 */
export const Person = Schema.Struct({
  sub: Schema.String,
  name: Schema.NullOr(Schema.String),
  email: Schema.NullOr(Schema.String),
  email_verified: Schema.NullOr(Schema.Boolean),
  picture: Schema.NullOr(Schema.String),
});

/**
 * The person signed in on a request, their scopes and the application's own data: what `session` gives, never a
 * token.
 *
 * @example
 * ```ts
 * const session = yield* clavia.session;
 * if (session !== null) yield* Effect.log(session.person.sub);
 * ```
 */
export const CurrentSession = Schema.Struct({
  person: Person,
  scopes: Schema.Array(Schema.String),
  /** The application's own data, as its `onSignedIn` gave it: JSON. */
  data: Schema.Unknown,
});

/** The person signed in on a request, decoded by {@link CurrentSession}. */
export type CurrentSession = typeof CurrentSession.Type;

/**
 * An access token an API accepted (RFC 9068 claims, or what introspection answered), decoded: what
 * `CurrentAccessToken` holds behind `ClaviaAuthentication`.
 *
 * @example
 * ```ts
 * const token = yield* CurrentAccessToken;
 * if (token.machine === true) yield* Effect.log(`a client acting as itself: ${token.clientId}`);
 * ```
 */
export const AccessToken = Schema.Struct({
  /** The person the token acts for, or `null` for a machine acting as itself. */
  sub: Schema.NullOr(Schema.String),
  clientId: Schema.NullOr(Schema.String),
  /**
   * Whether it is a client acting as itself: its `sub` is its `client_id` (RFC 9068 §2.2). A route's `acr` and
   * `maxAge` spare it, having no person to step up. Absent with a `@clavia-auth/core` older than the one that gives
   * it: a `sub` of `null` alone doesn't tell, since a token with no `sub` has one too.
   */
  machine: Schema.optional(Schema.Boolean),
  scopes: Schema.Array(Schema.String),
  /** When the person signed in, in seconds since the epoch (`auth_time`), or `null`. */
  authTime: Schema.NullOr(Schema.Number),
  acr: Schema.NullOr(Schema.String),
  /** The thumbprint of the DPoP key the token is bound to (`cnf.jkt`), or `null`. */
  jkt: Schema.NullOr(Schema.String),
  /** When it expires, in seconds since the epoch, or `null`. */
  expiresAt: Schema.NullOr(Schema.Number),
  checkedBy: Schema.Literals(["jwt", "introspection"]),
  /** Every claim, as read. */
  claims: Schema.Record(Schema.String, Schema.Unknown),
});

/** An accepted access token, decoded by {@link AccessToken}. */
export type AccessToken = typeof AccessToken.Type;
