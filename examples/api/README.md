# The Effect API example

An Effect 4 API checking Clavia's access tokens: an `HttpApi` (`effect/http-api`), with `ClaviaAuthentication` as its middleware. `GET /reports` takes `read:reports`, `POST /reports` takes `write:reports`; both answer who the token acts for and how it was checked, never the token. The end-to-end tests run it against Clavia's stack (`test/e2e/api.test.ts`).

```bash
npm run build
CLAVIA_ISSUER=https://auth.example.com CLAVIA_API_AUDIENCE=https://reports.example.com \
CLAVIA_API_URL=http://localhost:3001 node examples/api/server.ts
```

| Setting                                            | What                                                                            |
| -------------------------------------------------- | ------------------------------------------------------------------------------- |
| `CLAVIA_API_AUDIENCE`                              | The API's identifier at Clavia: a token for another API is refused              |
| `CLAVIA_API_URL`                                   | Where callers reach the API: what a DPoP proof must name, whatever `Host` says  |
| `CLAVIA_API_CLIENT_ID`, `CLAVIA_API_CLIENT_SECRET` | A client to introspect opaque tokens with (Clavia's default format); optional   |
| `REDIS_URL`                                        | Where DPoP proofs are remembered, shared by every process; in memory without it |
