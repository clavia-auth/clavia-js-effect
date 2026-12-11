# Clavia JS for Effect

`@clavia-auth/effect` · [npm](https://www.npmjs.com/package/@clavia-auth/effect)

The Clavia SDK for applications built with [Effect](https://effect.website) 4, on [`@clavia-auth/core`](https://github.com/clavia-auth/clavia-js-core): sign-in with the session on the server and refreshes serialised, typed errors, claims decoded with `Schema`, and an `HttpApi` middleware checking access tokens. No protocol logic lives here; every rule is the core's.

```bash
npm install @clavia-auth/effect @clavia-auth/core effect
```

## Try it

Two runnable examples, each with the steps that get it running against a Clavia:

- [`examples/app`](examples/app/README.md): an Effect application signing people in. Register a confidential client
  at Clavia with its three addresses, start it with your client and a Redis, open `/`, and sign in: the page shows
  the person from the session, and `/tokens` shows twenty fibres sharing one refresh.
- [`examples/api`](examples/api/README.md): an Effect `HttpApi` checking access tokens. Start it with your API's
  identifier, call `GET /reports` with a token from Clavia, and it answers who the token acts for, or the refusal
  with its challenge.

Both are what the end-to-end tests run against Clavia's stack, every night too.

## Signing people in

```ts
import { redisAttemptStore, redisReplayCache, redisSessionStore } from "@clavia-auth/core/redis";
import { ClaviaClient, currentSession } from "@clavia-auth/effect";

// CLAVIA_ISSUER, CLAVIA_CLIENT_ID, CLAVIA_CLIENT_SECRET, CLAVIA_APP_URL and CLAVIA_SESSION_KEY from Config
const ClaviaLive = ClaviaClient.layer({
  sessions: redisSessionStore(redis),
  attempts: redisAttemptStore(redis),
  replayCache: redisReplayCache(redis),
});

const Routes = Layer.mergeAll(
  // sign-in, the callback, sign-out and back-channel logout
  HttpRouter.add(
    "*",
    "/auth/*",
    Effect.flatMap(ClaviaClient, (clavia) => clavia.handle),
  ),
  HttpRouter.add(
    "GET",
    "/report",
    Effect.gen(function* () {
      const clavia = yield* ClaviaClient;
      const response = yield* clavia.fetch("https://reports.example.com/api"); // fails with StepUpRequired | SignInRefused
      return response === null
        ? HttpServerResponse.redirect("/auth/sign-in?return_to=/report")
        : HttpServerResponse.fromWeb(response);
    }),
  ),
).pipe(Layer.provide(ClaviaLive), Layer.provide(HttpServer.layerServices));

export const { handler } = HttpRouter.toWebHandler(Routes);
```

- **`ClaviaClient`** is a service: `session`, `accessToken`, `idToken`, `fetch(url)`, `handle` and `hasSessionCookie` read the request being served from the context. A `Layer` builds it from `Config`, the secrets read as `Config.Redacted`. Without stores, sessions are kept in memory, for development only: that is refused when `NODE_ENV` is `production`.
- **`idToken`** is the session's ID token, or `null` without a session, read without refreshing. It proves the sign-in to this application (to show a person their own sign-in, or as an `id_token_hint`); it is not a credential for an API, which `accessToken` and `fetch` are for, and never goes to the browser.
- **Errors** are the core's, as `Data.TaggedError`s with the same `_tag`, in each effect's error channel: `SignInRefused`, `StepUpRequired`, `TokenRefused`, `ManagementError` (`ClaviaError`).
- **Refreshes are serialised** by a `Semaphore` in the process, on top of the store's lock across processes: of twenty fibres asking for a due token at once, one refreshes and the others take its tokens.
- **Interrupting** a `fetch` aborts the call.

## Checking access tokens on an API

```ts
import { ClaviaAuthentication, ClaviaVerifier, CurrentAccessToken } from "@clavia-auth/effect";

class ReadReports extends ClaviaAuthentication.Service<ReadReports>()("ReadReports") {}

const Api = HttpApi.make("reports").add(
  HttpApiGroup.make("reports")
    .add(HttpApiEndpoint.get("list", "/reports", { success: Reports }))
    .middleware(ReadReports),
);

const ReportsLive = HttpApiBuilder.group(Api, "reports", (handlers) =>
  handlers.handle("list", () => Effect.flatMap(CurrentAccessToken, (token) => listReportsOf(token.sub))),
);

const ApiLive = HttpApiBuilder.layer(Api).pipe(
  Layer.provide(ReportsLive),
  Layer.provide(ClaviaAuthentication.layer(ReadReports, { scopes: ["read:reports"] })),
  Layer.provide(
    ClaviaVerifier.layer({ audience: "https://reports.example.com", url: "https://reports.example.com", replayCache }),
  ),
  Layer.provide(HttpServer.layerServices),
);

export const { handler } = HttpRouter.toWebHandler(ApiLive);
```

The token is checked by `@clavia-auth/core/api`: a JWT by the issuer's keys or an opaque token by introspection, the DPoP binding, `aud` before any scope. A refusal is answered as the core renders it, with its status and its `WWW-Authenticate` challenge, and never reaches the handler. One middleware class per set of requirements, since a DPoP proof is accepted once. `verify(request, options)` does the same outside an `HttpApi`, failing with `TokenRefused`.

`effect/http` and `effect/http-api`, which this package builds on, are marked unstable by Effect: an Effect minor version may need an update of this package.

Every SDK follows the standards only, configures itself from the issuer, and depends on nothing specific to Clavia, so it can be certified with the OpenID Foundation's relying-party tests.

## The Clavia SDKs

| Repository                                                          | Package                  | For                                                          |
| ------------------------------------------------------------------- | ------------------------ | ------------------------------------------------------------ |
| [clavia-js-core](https://github.com/clavia-auth/clavia-js-core)     | `@clavia-auth/core`      | Any JavaScript or TypeScript backend; the base of the others |
| [clavia-js-next](https://github.com/clavia-auth/clavia-js-next)     | `@clavia-auth/next`      | Next.js App Router applications                              |
| [clavia-js-effect](https://github.com/clavia-auth/clavia-js-effect) | `@clavia-auth/effect`    | Effect applications                                          |
| [clavia-php](https://github.com/clavia-auth/clavia-php)             | `clavia-auth/clavia-php` | PHP applications and APIs (PSR-7, PSR-15)                    |

[Clavia](https://github.com/clavia-auth/clavia) is an open-source OAuth 2.1 / OpenID Connect authorization server.

## Contributing

Work is planned on the [Clavia board](https://github.com/orgs/clavia-auth/projects/1). [CONTRIBUTING.md](CONTRIBUTING.md) explains how, and [SECURITY.md](SECURITY.md) how to report a vulnerability.

## Licence

BSD 3-Clause, see [LICENSE](LICENSE).
