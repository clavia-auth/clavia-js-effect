# The Effect application example

An Effect 4 application signing people in with Clavia: one HTTP handler (`effect/http`) behind Node.js's HTTP server, with `ClaviaClient` from a `Layer` built from `Config`. The end-to-end tests run it against Clavia's stack (`test/e2e/sign-in.test.ts`).

```bash
npm run build
CLAVIA_ISSUER=https://auth.example.com CLAVIA_CLIENT_ID=… CLAVIA_CLIENT_SECRET=… \
CLAVIA_APP_URL=http://localhost:3000 CLAVIA_SESSION_KEY=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=') \
REDIS_URL=redis://127.0.0.1:6379 node examples/app/server.ts
```

Register `{CLAVIA_APP_URL}/auth/callback` as the client's redirect URI, `{CLAVIA_APP_URL}/` as its post-logout redirect URI, and `{CLAVIA_APP_URL}/auth/backchannel-logout` as its back-channel logout URI.

| Page      | What it shows                                                                                               |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| `/`       | The person signed in (`currentSession`), or a sign-in link; a sign-out button                               |
| `/tokens` | Twenty fibres asking for the access token at once: their fingerprints, never a token (one refresh when due) |
| `/auth/*` | Sign-in, the callback, sign-out and back-channel logout, answered by the core                               |

For the end-to-end tests only: `CLAVIA_EXAMPLE_CONNECT_TO` and `CLAVIA_EXAMPLE_CA` reach the stack's names where it is published, and `CLAVIA_EXAMPLE_CLOCK_OFFSET` (seconds) moves this process's clock ahead so its access tokens look due. A real deployment sets none of them.
