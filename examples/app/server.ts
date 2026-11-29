// An Effect application signing people in with Clavia: an @effect/platform router, with ClaviaClient from a Layer
// built from Config. Run it with `node examples/app/server.ts` (Node.js 22.18 or later runs TypeScript as it is)
// after `npm run build`; examples/app/README.md says what to set.

import { createHash } from "node:crypto";

import { redisAttemptStore, redisReplayCache, redisSessionStore } from "@clavia-auth/core/redis";
import { ClaviaClient, currentSession } from "@clavia-auth/effect";
import { HttpApp, HttpRouter, HttpServerResponse } from "@effect/platform";
import { Effect } from "effect";
import { Redis } from "ioredis";

import { env, issuerFetch, optional, serve } from "../support.ts";

const redis = new Redis(env("REDIS_URL"));
const override = await issuerFetch();
/**
 * A test-only knob: seconds this process adds to the time, so its access tokens look due to it. The end-to-end
 * test runs further processes of this application with it, to make a refresh happen. A real deployment never sets it.
 */
const offset = Number(optional("CLAVIA_EXAMPLE_CLOCK_OFFSET") ?? "0") * 1000;

// The issuer, the client, the application's URL and the session key come from Config (CLAVIA_*).
const ClaviaLive = ClaviaClient.layer({
  sessions: redisSessionStore(redis),
  attempts: redisAttemptStore(redis),
  replayCache: redisReplayCache(redis),
  ...(override === undefined ? {} : { fetch: override }),
  ...(offset === 0 ? {} : { clock: { now: () => Date.now() + offset } }),
});

/** A short fingerprint of a token, to compare tokens on a page without showing one. */
const fingerprint = (token: string | null): string =>
  token === null ? "none" : createHash("sha256").update(token).digest("hex").slice(0, 12);

const escape = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => `&#${String(character.charCodeAt(0))};`);

const page = (body: string) =>
  HttpServerResponse.html(
    `<!doctype html><html><head><title>Clavia Effect example</title></head><body>${body}</body></html>`,
  );

const router = HttpRouter.empty.pipe(
  // Sign-in, the callback, sign-out and back-channel logout: the core answers them.
  HttpRouter.all(
    "/auth/*",
    Effect.flatMap(ClaviaClient, (clavia) => clavia.handle),
  ),
  HttpRouter.get(
    "/",
    Effect.map(currentSession, (session) =>
      page(
        session === null
          ? '<p>Signed out.</p><a href="/auth/sign-in?return_to=/">Sign in</a>'
          : `<p id="person">${escape(session.person.name ?? session.person.sub)}</p>` +
              '<form method="post" action="/auth/sign-out"><button type="submit">Sign out</button></form>',
      ),
    ),
  ),
  // Twenty fibres ask for the access token at once: when it is due, one refreshes and the others take its tokens.
  // The page shows their fingerprints, never a token.
  HttpRouter.get(
    "/tokens",
    Effect.gen(function* () {
      const clavia = yield* ClaviaClient;
      const tokens = yield* Effect.all(
        Array.from({ length: 20 }, () =>
          clavia.accessToken.pipe(Effect.catchTag("SignInRefused", () => Effect.succeed(null))),
        ),
        { concurrency: "unbounded" },
      );

      return page(tokens.map((token) => `<span class="fingerprint">${fingerprint(token)}</span>`).join(" "));
    }),
  ),
);

const { handler } = HttpApp.toWebHandlerLayer(router, ClaviaLive);

serve((request) => handler(request), Number(optional("PORT") ?? "3000"), "The example application");
