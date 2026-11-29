// An Effect API checking Clavia's access tokens: an Effect 4 HttpApi, with ClaviaAuthentication as its
// middleware on @clavia-auth/core/api. Run it with `node examples/api/server.ts` after `npm run build`;
// examples/api/README.md says what to set.

import { memoryReplayCache } from "@clavia-auth/core";
import { createVerifier } from "@clavia-auth/core/api";
import { redisReplayCache } from "@clavia-auth/core/redis";
import { ClaviaAuthentication, ClaviaVerifier, CurrentAccessToken } from "@clavia-auth/effect";
import { HttpRouter, HttpServer } from "effect/http";
import { HttpApi, HttpApiBuilder, HttpApiEndpoint, HttpApiGroup } from "effect/http-api";
import { Effect, Layer, Schema } from "effect";
import { Redis } from "ioredis";

import { env, issuerFetch, optional, serve } from "../support.ts";

const redisUrl = optional("REDIS_URL");
const introspectionClient = optional("CLAVIA_API_CLIENT_ID");
const override = await issuerFetch();

const verifier = createVerifier({
  issuer: env("CLAVIA_ISSUER"),
  // The API's identifier at Clavia: a token for another API is refused.
  audience: env("CLAVIA_API_AUDIENCE"),
  // Where callers reach this API: what a DPoP proof must name, whatever the request's Host says.
  url: env("CLAVIA_API_URL"),
  // Each DPoP proof accepted once: shared by every process with Redis, this process alone without.
  replayCache:
    redisUrl === undefined ? memoryReplayCache({ production: false }) : redisReplayCache(new Redis(redisUrl)),
  ...(introspectionClient === undefined
    ? {}
    : { introspection: { clientId: introspectionClient, clientSecret: env("CLAVIA_API_CLIENT_SECRET") } }),
  ...(override === undefined ? {} : { fetch: override }),
});

/** Reading reports takes `read:reports`, writing them `write:reports`: one middleware each. */
class ReadReports extends ClaviaAuthentication.Service<ReadReports>()("ReadReports") {}
class WriteReports extends ClaviaAuthentication.Service<WriteReports>()("WriteReports") {}

/** Who the token acts for and how it was checked; never the token itself. */
const Caller = Schema.Struct({
  sub: Schema.NullOr(Schema.String),
  clientId: Schema.NullOr(Schema.String),
  scopes: Schema.Array(Schema.String),
  checkedBy: Schema.String,
  bound: Schema.Boolean,
});

const Reports = HttpApi.make("reports")
  .add(
    HttpApiGroup.make("read")
      .add(HttpApiEndpoint.get("list", "/reports", { success: Caller }))
      .middleware(ReadReports),
  )
  .add(
    HttpApiGroup.make("write")
      .add(HttpApiEndpoint.post("write", "/reports", { success: Caller }))
      .middleware(WriteReports),
  );

const caller = Effect.map(CurrentAccessToken, (token) => ({
  sub: token.sub,
  clientId: token.clientId,
  scopes: token.scopes,
  checkedBy: token.checkedBy,
  bound: token.jkt !== null,
}));

const ApiLive = HttpApiBuilder.layer(Reports).pipe(
  Layer.provide(HttpApiBuilder.group(Reports, "read", (handlers) => handlers.handle("list", () => caller))),
  Layer.provide(HttpApiBuilder.group(Reports, "write", (handlers) => handlers.handle("write", () => caller))),
  Layer.provide(ClaviaAuthentication.layer(ReadReports, { scopes: ["read:reports"] })),
  Layer.provide(ClaviaAuthentication.layer(WriteReports, { scopes: ["write:reports"] })),
  Layer.provide(Layer.succeed(ClaviaVerifier, verifier)),
  Layer.provide(HttpServer.layerServices),
);

const { handler } = HttpRouter.toWebHandler(ApiLive, { disableLogger: true });
const metadata = verifier.metadataRoute();
const metadataPath = new URL(verifier.metadataUrl).pathname;

serve(
  // The API's RFC 9728 metadata, which every challenge names; everything else is the HttpApi's.
  (request) => (new URL(request.url).pathname === metadataPath ? Promise.resolve(metadata(request)) : handler(request)),
  Number(optional("PORT") ?? "3001"),
  `The example API on ${env("CLAVIA_API_URL")}`,
);
