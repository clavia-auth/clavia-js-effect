# CLAUDE.md

Guidance for working in this repository: what it is for, the rules a change must keep, and how work
moves through the backlog.

This repository is the Clavia SDK for applications built with [Effect](https://effect.website): the npm package `@clavia-auth/effect`. It is one of the three Clavia SDKs
([core](https://github.com/clavia-auth/clavia-js-core), [Next.js](https://github.com/clavia-auth/clavia-js-next),
[Effect](https://github.com/clavia-auth/clavia-js-effect)) for applications that sign people in with
[Clavia](https://github.com/clavia-auth/clavia), an OAuth 2.1 / OpenID Connect authorization server.

**Status: first slice.** The SDKs are designed in clavia#224 (`docs/design/sdks.md` in clavia). The package, its
toolchain, `ClaviaClient`, the tagged errors, the `Schema` claims and the `HttpApi` middleware are here (slice 8),
on `@clavia-auth/core` `^0.3.0` and Effect 4.

## Working agreements

- **Work goes through the backlog and pull requests.** Claude takes an issue, works on a branch, commits, pushes
  and opens a pull request, then merges it itself, squashed, once every required check is green, unless the
  maintainer said to wait for their review. Claude never approves, pushes to `main` or bypasses a ruleset
  (`--admin`); a design's pull request is the maintainer's to merge, and a release tag waits for their go. The
  steps are skills in `.claude/skills/`: `ticket-pick`, `ticket-work`, `ticket-review`, `ticket-triage`,
  `ticket-design`, `ticket-release`; `CONTRIBUTING.md` describes the board they move issues on.
- **No attribution trailer or signature** in commit messages or pull request bodies.
- The design in clavia's `docs/design/sdks.md` is the source of truth for the public surface; a change to it
  goes through that document first.

## What it covers

- **`ClaviaClient` as a service**, provided by a `Layer` built from `Config` (the issuer, the client).
- **Typed errors**: the core's errors as `Data.TaggedError`s, in the type signatures.
- **`Schema`** for claims. Outbound calls are the core's, on the Fetch API: protocol logic lives there, and an
  application passes its own `fetch` when it needs to.
- **An `HttpApi` middleware** that checks access tokens (RFC 9068, introspection, DPoP) on an API's routes.
- **Refresh serialised** with a `Semaphore` in the process, and the shared store's lock across processes.

## Layout

- `src/client.ts`: `ClaviaClient` (the service, its `Layer` from `Config`, the per-browser `Semaphore`),
  `currentSession`.
- `src/errors.ts`: the core's errors as `Data.TaggedError`s, one to one, and `fromCore`.
- `src/schema.ts`: `Person`, `CurrentSession`, `AccessToken`.
- `src/api.ts`: `ClaviaVerifier`, `ClaviaAuthentication` (the `HttpApi` middleware), `CurrentAccessToken`, `verify`.
- `examples/app` and `examples/api`: an Effect application and an Effect API, run with `node` (TypeScript as it is)
  against the build; `examples/support.ts` is Node.js's server in front of their handlers.
- `test/`: unit tests against core's `fakeProvider` and memory stores; `test/e2e/`: the examples against clavia's
  stack (`test/e2e/README.md`), run by `npm run e2e`, not by `npm run check`.
- Releasing is `docs/RELEASING.md`: a tag publishes on npm with provenance.

## Rules

- **Standards only.** OpenID Connect Core and Discovery, RFC 9126 (PAR), RFC 9449 (DPoP), RFC 9068 (JWT access
  tokens), RFC 7662 (introspection), RFC 9470 (step-up), Back-Channel Logout 1.0. The SDK configures itself from
  the issuer and works with any conformant server; cite the section a non-obvious decision follows.
- **Built on `@clavia-auth/core`** (clavia-js-core): protocol logic lives there, never here. This package gives it an Effect-native surface.
- **Effect is a peer dependency**, never bundled: `effect` 4 alone, as the design states (§2, _Runtimes_); its
  HTTP modules are `effect/http` and `effect/http-api`. Effect marks those modules unstable, so an Effect minor
  version may need this package updated: the CI and end-to-end runs on Dependabot's update show it. A new Effect
  major is a design change first.
- **Clavia's security invariants hold on the client side too**: PKCE (S256) always; redirect URIs and issuers
  compared exactly; a refresh token used once; secrets and tokens never logged.
- **Depends on**: clavia-js-core.
- **Versions of its own.** `@clavia-auth/effect` follows Semantic Versioning apart from Clavia and the other SDKs
  (`sdks.md` §2, _Versions_); each release states the `@clavia-auth/core` range it supports and the Clavia releases
  it is tested against (**ticket-release**); a milestone names a Clavia release, not this package's version.
- Document every public export, with an example; a breaking change is a minor version before 1.0, a major one
  after.

## Definition of done

1. The behaviour is covered by tests, including the refusals.
2. `npm run check` and `npm run build` are green.
3. Public exports are documented.
4. This file is updated when a rule or the scope changes.
