# Changelog

All notable changes to `@clavia-auth/effect` are written here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html) with a version of its own. Each release states the
`@clavia-auth/core` range it supports and the Clavia releases it is tested against.

## [Unreleased]

### Added

- **`clavia.idToken`** (#22): the session's compact ID token, or `null` without a session, an Effect beside
  `accessToken` on `@clavia-auth/core`'s `idToken()`. It reads the session as `session` does and refreshes nothing.
  It proves the sign-in to the application (to show a person their own sign-in, or as an `id_token_hint`) and is
  not a credential for an API.

### Changed

- **`@clavia-auth/core` 0.9 is required** (`^0.9.0`), for `idToken()`. With it, an ID token a refresh returns is
  held to OpenID Connect Core §12.2: one that passes replaces the session's, one that fails ends the session
  (`accessToken` and `idToken` are then `null`) where it used to fail with `SignInRefused`; `onRefreshRefused`, a core
  option passed through, is told. Clavia returns no ID token at a refresh: nothing changes against it.

## [0.3.1] - 2026-12-01

`@clavia-auth/core` 0.7 is accepted too. Tested against Clavia 0.6.1 and `edge`, on core 0.7.

### Changed

- `@clavia-auth/core` 0.7 is accepted (`^0.4.0 || ^0.5.0 || ^0.6.0 || ^0.7.0`). Nothing to change. With it,
  `GET /auth/sign-in?login_hint=ada@example.com` passes the address on to the issuer through `handle`, which hands
  the core the request as the browser sent it (OpenID Connect Core §3.1.2.1); Clavia reads it from its release after
  0.6.1 (clavia-auth/clavia#298). The keys that check a back-channel logout token are fetched again once they are an
  hour old.

## [0.3.0] - 2026-11-30

`@clavia-auth/core` 0.6 is accepted too. It checks a back-channel logout token without calling the issuer, and holds
ID and logout tokens to the algorithm the client is registered with (`idTokenSigningAlgorithm`, RS256 by default),
which this package passes through like every core option. Tested against Clavia 0.6.1 and `edge`, on core 0.6.

### Changed

- `@clavia-auth/core` 0.6 is accepted (`^0.4.0 || ^0.5.0 || ^0.6.0`). An issuer that signs with anything but RS256 needs
  `idTokenSigningAlgorithm` set, as core 0.6 says; Clavia signs with RS256.

## [0.2.0] - 2026-11-29

`AccessToken.machine` tells a client acting as itself from a person's token, on `@clavia-auth/core` `^0.4.0`, whose
token checks spare such a token a route's sign-in level and age. Tested against Clavia 0.6.1 and `edge`.

### Changed

- **Breaking:** `@clavia-auth/core` `^0.4.0` (was `^0.3.0`), the first core that gives `AccessToken.machine`, which
  is now required: a handler never has to consider its absence. An application on core 0.3 moves to 0.4.

### Added

- `AccessToken.machine`: whether the token is a client acting as itself (its `sub` is its `client_id`). A route's
  `acr` and `maxAge` spare such a token, as `@clavia-auth/core` 0.4 does (clavia-auth/clavia-js-core#42). Tell a
  machine by it, not by `sub === null`.

## [0.1.0] - 2026-11-29

The first release: sign-in and access token checks for Effect 4 applications, on `@clavia-auth/core` `^0.3.0`, with
typed errors, layers and `Schema` end to end. Node.js 22.12 or later. Tested against Clavia 0.6.1 and `edge`, end
to end: an example Effect application signs in and refreshes in parallel across three processes without a replay,
and an example Effect API accepts JWT, opaque and DPoP-bound tokens from Clavia and refuses each attack.

### Added

- `ClaviaClient`: sign-in for an Effect 4 application on `@clavia-auth/core` (`^0.3.0`), as a service. `session`,
  `accessToken`, `fetch(url)`, `handle` and `hasSessionCookie` read the request being served from the context.
  `ClaviaClient.layer()` builds it from `Config` (`CLAVIA_ISSUER`, `CLAVIA_CLIENT_ID`, `CLAVIA_CLIENT_SECRET`,
  `CLAVIA_APP_URL`, `CLAVIA_SESSION_KEY`, the secrets as `Config.Redacted`); without stores, sessions are kept in
  memory, refused in production.
- Refreshes serialised by a `Semaphore` in the process, on top of the store's lock across processes: fibres asking
  for a due token at once make one refresh.
- The core's errors as `Data.TaggedError`s, one to one and with the same `_tag`: `SignInRefused`, `StepUpRequired`,
  `TokenRefused`, `ManagementError` (`ClaviaError`, `fromCore`).
- `Person`, `CurrentSession` and `AccessToken`, as `Schema`s: what the session and an accepted token are decoded
  with.
- `ClaviaAuthentication`: an `HttpApi` middleware checking access tokens on `@clavia-auth/core/api`, one class per
  set of requirements (`ClaviaAuthentication.Service`), the accepted token provided as `CurrentAccessToken`, a
  refusal answered as the core renders it. `ClaviaVerifier` provides the verifier, and `verify()` checks a request
  outside an `HttpApi`. Effect marks `effect/http-api` unstable: an Effect minor version may need an update of this
  package.

[Unreleased]: https://github.com/clavia-auth/clavia-js-effect/compare/v0.3.1...HEAD
[0.3.1]: https://github.com/clavia-auth/clavia-js-effect/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/clavia-auth/clavia-js-effect/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/clavia-auth/clavia-js-effect/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/clavia-auth/clavia-js-effect/releases/tag/v0.1.0
