# Clavia JS for Effect

`@clavia-auth/effect` · not published yet

**Status: planned.** This repository will hold the Clavia SDK for applications built with [Effect](https://effect.website). Nothing is published yet: the SDKs are being designed in [clavia#224](https://github.com/clavia-auth/clavia/issues/224), and the design will live in clavia's `docs/design/sdks.md`.

## What it will do

- **`ClaviaClient` as a service**, provided by a `Layer` built from `Config` (the issuer, the client).
- **Typed errors**: the core's errors as `Data.TaggedError`s, in the type signatures.
- **`Schema`** for claims and metadata; `@effect/platform`'s `HttpClient` for outbound calls.
- **An `HttpApi` middleware** that checks access tokens (RFC 9068, introspection, DPoP) on an API's routes.
- **Refresh serialised** with a `Semaphore` in the process, and the shared store's lock across processes.

Every SDK follows the standards only, configures itself from the issuer, and depends on nothing specific to Clavia, so it can be certified with the OpenID Foundation's relying-party tests.

## The Clavia SDKs

| Repository                                                          | Package               | For                                                          |
| ------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------ |
| [clavia-js-core](https://github.com/clavia-auth/clavia-js-core)     | `@clavia-auth/core`   | Any JavaScript or TypeScript backend; the base of the others |
| [clavia-js-next](https://github.com/clavia-auth/clavia-js-next)     | `@clavia-auth/next`   | Next.js App Router applications                              |
| [clavia-js-effect](https://github.com/clavia-auth/clavia-js-effect) | `@clavia-auth/effect` | Effect applications                                          |

[Clavia](https://github.com/clavia-auth/clavia) is an open-source OAuth 2.1 / OpenID Connect authorization server.

## Contributing

Work is planned on the [Clavia board](https://github.com/orgs/clavia-auth/projects/1). [CONTRIBUTING.md](CONTRIBUTING.md) explains how, and [SECURITY.md](SECURITY.md) how to report a vulnerability.

## Licence

BSD 3-Clause, see [LICENSE](LICENSE).
