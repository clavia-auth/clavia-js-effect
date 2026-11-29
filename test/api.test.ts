import * as core from "@clavia-auth/core";
import { dpopProver, fakeProvider } from "@clavia-auth/core/testing";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Effect, Exit, Layer, Schema } from "effect";
import { afterEach, describe, expect, it } from "vitest";

import { ClaviaAuthentication, ClaviaVerifier, CurrentAccessToken, verify } from "../src/index.js";

const API = "https://api.example.test";

class ReadReports extends ClaviaAuthentication.Service<ReadReports>()("ReadReports") {}

const Reports = HttpApi.make("reports").add(
  HttpApiGroup.make("reports")
    .add(
      HttpApiEndpoint.get("me", "/me", {
        success: Schema.Struct({ sub: Schema.NullOr(Schema.String), scopes: Schema.Array(Schema.String) }),
      }),
    )
    .middleware(ReadReports),
);

const disposals: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(disposals.splice(0).map((dispose) => dispose()));
});

async function setUp() {
  const fake = await fakeProvider();
  const verifierLayer = ClaviaVerifier.layer({
    issuer: fake.issuer,
    audience: API,
    url: API,
    replayCache: core.memoryReplayCache({ production: false }),
    introspection: { clientId: fake.clientId, clientSecret: fake.clientSecret },
    fetch: fake.fetch,
  });
  const group = HttpApiBuilder.group(Reports, "reports", (handlers) =>
    handlers.handle("me", () => Effect.map(CurrentAccessToken, (token) => ({ sub: token.sub, scopes: token.scopes }))),
  );
  const live = HttpApiBuilder.layer(Reports).pipe(
    Layer.provide(group),
    Layer.provide(ClaviaAuthentication.layer(ReadReports, { scopes: ["read:reports"] })),
    Layer.provide(verifierLayer),
    Layer.provide(HttpServer.layerServices),
  );
  const { handler, dispose } = HttpRouter.toWebHandler(live, { disableLogger: true });
  disposals.push(dispose);

  return { fake, handler, verifierLayer };
}

describe("ClaviaAuthentication", () => {
  it("puts the accepted token in the context: a JWT", async () => {
    const { fake, handler } = await setUp();
    const token = await fake.apiToken({ audience: API, scope: "read:reports" });

    const response = await handler(new Request(`${API}/me`, { headers: { Authorization: `Bearer ${token}` } }));

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ scopes: ["read:reports"] });
  });

  it("accepts an opaque token by introspection", async () => {
    const { fake, handler } = await setUp();
    const token = await fake.apiToken({ audience: API, scope: "read:reports", format: "opaque" });

    const response = await handler(new Request(`${API}/me`, { headers: { Authorization: `Bearer ${token}` } }));

    expect(response.status).toBe(200);
    expect(fake.introspections).toBe(1);
  });

  it("answers a request without credentials with the core's bare challenge", async () => {
    const { handler } = await setUp();

    const response = await handler(new Request(`${API}/me`));

    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toMatch(/^Bearer /);
    expect(response.headers.get("WWW-Authenticate")).toContain("resource_metadata=");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("refuses a token for another API before any scope", async () => {
    const { fake, handler } = await setUp();
    const token = await fake.apiToken({ audience: "https://other.example.test", scope: "read:reports" });

    const response = await handler(new Request(`${API}/me`, { headers: { Authorization: `Bearer ${token}` } }));

    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toContain('error="invalid_token"');
  });

  it("refuses a token short of the scope, naming it", async () => {
    const { fake, handler } = await setUp();
    const token = await fake.apiToken({ audience: API, scope: "write:reports" });

    const response = await handler(new Request(`${API}/me`, { headers: { Authorization: `Bearer ${token}` } }));

    expect(response.status).toBe(403);
    expect(response.headers.get("WWW-Authenticate")).toContain('error="insufficient_scope"');
    expect(response.headers.get("WWW-Authenticate")).toContain('scope="read:reports"');
  });

  it("refuses a token signed with no key", async () => {
    const { fake, handler } = await setUp();
    const token = await fake.apiToken({ audience: API, scope: "read:reports", signedWith: "none" });

    const response = await handler(new Request(`${API}/me`, { headers: { Authorization: `Bearer ${token}` } }));

    expect(response.status).toBe(401);
  });

  it("accepts a DPoP-bound token with its proof, once, and never as a bearer token", async () => {
    const { fake, handler } = await setUp();
    const prover = await dpopProver();
    const token = await fake.apiToken({ audience: API, scope: "read:reports", jkt: prover.jkt });
    const proof = await prover.proof({ method: "GET", url: `${API}/me`, accessToken: token });
    const send = (headers: Record<string, string>) => handler(new Request(`${API}/me`, { headers }));

    expect((await send({ Authorization: `DPoP ${token}`, DPoP: proof })).status).toBe(200);
    expect((await send({ Authorization: `DPoP ${token}`, DPoP: proof })).status).toBe(401);
    expect((await send({ Authorization: `Bearer ${token}` })).status).toBe(401);
  });
});

describe("verify", () => {
  it("fails with a typed TokenRefused outside an HttpApi", async () => {
    const { verifierLayer } = await setUp();

    const exit = await Effect.runPromiseExit(
      verify(new Request(`${API}/me`)).pipe(
        Effect.catchTag("TokenRefused", (refused) => Effect.succeed(refused.response().status)),
        Effect.provide(verifierLayer),
      ),
    );

    expect(exit).toStrictEqual(Exit.succeed(401));
  });
});
