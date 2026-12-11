import * as core from "@clavia-auth/core";
import { fakeProvider, type FakeProviderOptions } from "@clavia-auth/core/testing";
import { HttpServerRequest } from "effect/http";
import { Cause, ConfigProvider, Effect, Exit, Layer, Option } from "effect";
import { describe, expect, it } from "vitest";

import {
  ClaviaClient,
  type ClaviaLayerOptions,
  currentSession,
  fromCore,
  ManagementError,
  optionalSession,
  SignInRefused,
  TokenRefused,
} from "../src/index.js";

const APP = "https://app.example.test";
const API = "https://api.example.test";
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)))
  .replace(/\+/g, "-")
  .replace(/\//g, "_")
  .replace(/=+$/, "");
const MINUTE = 60_000;

function clock(start = Date.now()) {
  let now = start;

  return { now: () => now, advance: (ms: number) => (now += ms) };
}

async function setUp(options: ClaviaLayerOptions = {}, provider: FakeProviderOptions = {}) {
  const time = clock();
  const fake = await fakeProvider({ clock: time, ...provider });
  const store = core.memorySessionStore({ production: false, clock: time });
  let locks = 0;
  const sessions: core.SessionStore = {
    ...store,
    exclusively: (key, work) => {
      locks += 1;

      return store.exclusively(key, work);
    },
  };
  let api: ((request: Request) => Response) | null = null;
  const config = ConfigProvider.fromEnv({
    env: {
      CLAVIA_ISSUER: fake.issuer,
      CLAVIA_CLIENT_ID: fake.clientId,
      CLAVIA_CLIENT_SECRET: fake.clientSecret,
      CLAVIA_APP_URL: APP,
      CLAVIA_SESSION_KEY: KEY,
    },
  });
  const layer = ClaviaClient.layer({
    sessions,
    attempts: core.memoryAttemptStore({ production: false, clock: time }),
    replayCache: core.memoryReplayCache({ production: false, clock: time }),
    clock: time,
    fetch: (input, init) => {
      const request = new Request(input, init);
      if (request.url.startsWith(API) && api !== null) {
        return Promise.resolve(api(request));
      }

      return fake.fetch(input, init);
    },
    ...options,
  }).pipe(Layer.provide(ConfigProvider.layer(config)));

  const run = <A, E>(
    effect: Effect.Effect<A, E, ClaviaClient | HttpServerRequest.HttpServerRequest>,
    request: Request,
  ) =>
    Effect.runPromiseExit(
      effect.pipe(
        Effect.provideService(HttpServerRequest.HttpServerRequest, HttpServerRequest.fromWeb(request)),
        Effect.provide(layer),
      ),
    );
  const handle = (request: Request) =>
    Effect.runPromise(
      Effect.flatMap(ClaviaClient, (clavia) => clavia.core.handle(request) as unknown as Effect.Effect<Response>).pipe(
        Effect.provide(layer),
      ),
    );

  /** Signs in through the core's routes, and returns a request carrying the session cookie. */
  const signIn = async () => {
    const clavia = await Effect.runPromise(Effect.provide(ClaviaClient, layer));
    const started = await clavia.core.handle(new Request(`${APP}/auth/sign-in`));
    const attempt = (started.headers.getSetCookie()[0] ?? "").split(";")[0] ?? "";
    const callback = await fake.authorize(started.headers.get("Location") ?? "");
    const done = await clavia.core.handle(new Request(callback, { headers: { Cookie: attempt } }));
    const cookie =
      done.headers
        .getSetCookie()
        .find((value) => value.startsWith("__Host-clavia_session="))
        ?.split(";")[0] ?? "";

    return { clavia, request: () => new Request(`${APP}/reports`, { headers: { Cookie: cookie } }) };
  };

  return {
    fake,
    time,
    layer,
    run,
    handle,
    signIn,
    locks: () => locks,
    api: (answer: (request: Request) => Response) => {
      api = answer;
    },
  };
}

describe("ClaviaClient.layer", () => {
  it("reads the issuer, the client and the session key from Config", async () => {
    const { run } = await setUp();

    const exit = await run(currentSession, new Request(`${APP}/reports`));

    expect(exit).toStrictEqual(Exit.succeed(null));
  });

  it("fails with a ConfigError when a setting is missing", async () => {
    const layer = ClaviaClient.layer().pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} }))));

    const exit = await Effect.runPromiseExit(Effect.provide(ClaviaClient, layer));

    expect(Exit.isFailure(exit)).toBe(true);
    expect(String(exit)).toContain("CLAVIA_ISSUER");
  });

  it("refuses to keep sessions in memory in production", async () => {
    const fake = await fakeProvider();
    const layer = ClaviaClient.layer({
      issuer: fake.issuer,
      clientId: fake.clientId,
      clientSecret: fake.clientSecret,
      appUrl: APP,
      sessionKey: KEY,
    }).pipe(Layer.provide(ConfigProvider.layer(ConfigProvider.fromEnv({ env: { NODE_ENV: "production" } }))));

    const exit = await Effect.runPromiseExit(Effect.provide(ClaviaClient, layer));

    expect(Exit.isFailure(exit)).toBe(true);
    expect(Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "").toContain("refused in production");
  });
});

describe("a session", () => {
  it("is the person, their scopes and the data, decoded, and never a token", async () => {
    const { run, signIn } = await setUp();
    const { request } = await signIn();

    const exit = await run(currentSession, request());

    expect(Exit.isSuccess(exit)).toBe(true);
    const session = Exit.isSuccess(exit) ? exit.value : null;
    expect(session?.person.sub).toBeTypeOf("string");
    expect(session?.scopes).toContain("openid");
    expect(JSON.stringify(session)).not.toMatch(/access|refresh|eyJ/i);
  });

  it("is Option.none() without a cookie", async () => {
    const { run } = await setUp();

    expect(await run(optionalSession, new Request(`${APP}/reports`))).toStrictEqual(Exit.succeed(Option.none()));
  });
});

describe("the access token", () => {
  it("is refreshed once for twenty fibres asking at once, and only the first takes the store's lock", async () => {
    const { run, signIn, fake, time, locks } = await setUp();
    const { request } = await signIn();
    time.advance(5 * MINUTE);

    const exit = await run(
      Effect.all(
        Array.from({ length: 20 }, () => Effect.flatMap(ClaviaClient, (clavia) => clavia.accessToken)),
        { concurrency: "unbounded" },
      ),
      request(),
    );

    expect(Exit.isSuccess(exit)).toBe(true);
    const tokens = Exit.isSuccess(exit) ? exit.value : [];
    expect(new Set(tokens).size).toBe(1);
    expect(tokens[0]).toBeTypeOf("string");
    expect(fake.refreshes).toBe(1);
    // The fibres waited in this process: the first one took the store's lock twice (to write when it was last
    // seen, then to refresh), the nineteen others never.
    expect(locks()).toBe(2);
  });

  it("is null once the issuer refuses the refresh token", async () => {
    const { run, signIn, fake, time } = await setUp();
    const { request } = await signIn();
    time.advance(5 * MINUTE);
    fake.next.token = { error: "invalid_grant" };

    expect(
      await run(
        Effect.flatMap(ClaviaClient, (clavia) => clavia.accessToken),
        request(),
      ),
    ).toStrictEqual(Exit.succeed(null));
  });

  it("fails with a typed SignInRefused when the refresh fails otherwise", async () => {
    const { run, signIn, fake, time } = await setUp();
    const { request } = await signIn();
    time.advance(5 * MINUTE);
    fake.next.token = { error: "server_error", status: 500 };

    const exit = await run(
      Effect.flatMap(ClaviaClient, (clavia) => clavia.accessToken).pipe(
        Effect.catchTag("SignInRefused", (error) => Effect.succeed(`refused: ${error.reason}`)),
      ),
      request(),
    );

    expect(exit).toStrictEqual(Exit.succeed("refused: provider_error"));
  });
});

describe("the ID token", () => {
  const idToken = Effect.flatMap(ClaviaClient, (clavia) => clavia.idToken);
  const accessToken = Effect.flatMap(ClaviaClient, (clavia) => clavia.accessToken);
  const claims = (token: string | null) =>
    JSON.parse(Buffer.from((token ?? "").split(".")[1] ?? "", "base64url").toString()) as Record<string, unknown>;

  it("is the session's compact ID token, for the person signed in", async () => {
    const { run, signIn, fake } = await setUp();
    const { request } = await signIn();

    const exit = await run(idToken, request());
    const session = await run(currentSession, request());

    const token = Exit.isSuccess(exit) ? exit.value : null;
    expect(token?.split(".")).toHaveLength(3);
    expect(claims(token)).toMatchObject({
      iss: fake.issuer,
      aud: fake.clientId,
      sub: Exit.isSuccess(session) ? session.value?.person.sub : undefined,
    });
  });

  it("is null without a session", async () => {
    const { run } = await setUp();

    expect(await run(idToken, new Request(`${APP}/reports`))).toStrictEqual(Exit.succeed(null));
  });

  it("refreshes nothing, and is still returned past its expiry", async () => {
    const { run, signIn, fake, time } = await setUp();
    const { request } = await signIn();
    const before = await run(idToken, request());
    time.advance(120 * MINUTE);

    const after = await run(idToken, request());

    expect(after).toStrictEqual(before);
    expect(fake.refreshes).toBe(0);
  });

  it("is the new one after a refresh that returned one", async () => {
    const { run, signIn, fake, time } = await setUp();
    const { request } = await signIn();
    const first = await run(idToken, request());
    time.advance(5 * MINUTE);
    await run(accessToken, request());

    const exit = await run(idToken, request());

    expect(fake.refreshes).toBe(1);
    const token = Exit.isSuccess(exit) ? exit.value : null;
    expect(token).not.toBeNull();
    expect(exit).not.toStrictEqual(first);
    expect(claims(token).sub).toBe(claims(Exit.isSuccess(first) ? first.value : null).sub);
    expect(claims(token).iat).toBeGreaterThan(claims(Exit.isSuccess(first) ? first.value : null).iat as number);
  });

  it("is kept after a refresh that returned none", async () => {
    const { run, signIn, fake, time } = await setUp({}, { idTokenOnRefresh: false });
    const { request } = await signIn();
    const first = await run(idToken, request());
    time.advance(5 * MINUTE);
    await run(accessToken, request());

    expect(fake.refreshes).toBe(1);
    expect(await run(idToken, request())).toStrictEqual(first);
  });

  it("is null once a refresh returned one that fails OpenID Connect Core §12.2's checks: the session ended", async () => {
    const refused: string[] = [];
    const { run, signIn, fake, time } = await setUp({
      onRefreshRefused: (error) => {
        refused.push(error.reason);
      },
    });
    const { request } = await signIn();
    time.advance(5 * MINUTE);
    fake.next.idToken = { claims: { sub: "usr_someone_else" } };

    expect(await run(accessToken, request())).toStrictEqual(Exit.succeed(null));
    expect(await run(idToken, request())).toStrictEqual(Exit.succeed(null));
    expect(await run(currentSession, request())).toStrictEqual(Exit.succeed(null));
    expect(refused).toStrictEqual(["provider_error"]);
  });
});

describe("fetch", () => {
  it("calls an API with the session's token", async () => {
    const { run, signIn, api } = await setUp();
    const { request } = await signIn();
    let authorization: string | null = null;
    api((call) => {
      authorization = call.headers.get("Authorization");

      return Response.json({ ok: true });
    });

    const exit = await run(
      Effect.flatMap(ClaviaClient, (clavia) => clavia.fetch(`${API}/reports`)).pipe(
        Effect.flatMap((response) => Effect.promise(() => response?.json() ?? Promise.resolve(null))),
      ),
      request(),
    );

    expect(exit).toStrictEqual(Exit.succeed({ ok: true }));
    expect(authorization).toMatch(/^Bearer /);
  });

  it("fails with StepUpRequired when the API asks for a stronger sign-in", async () => {
    const { run, signIn, api } = await setUp();
    const { request } = await signIn();
    api(
      () =>
        new Response(null, {
          status: 401,
          headers: {
            "WWW-Authenticate": 'Bearer error="insufficient_user_authentication", acr_values="urn:example:acr:mfa"',
          },
        }),
    );

    const exit = await run(
      Effect.flatMap(ClaviaClient, (clavia) => clavia.fetch(`${API}/reports`)).pipe(
        Effect.catchTag("StepUpRequired", (error) => Effect.succeed(error.signInPath("/reports"))),
      ),
      request(),
    );

    expect(Exit.isSuccess(exit) ? exit.value : null).toBe(
      "/auth/sign-in?acr_values=urn%3Aexample%3Aacr%3Amfa&return_to=%2Freports",
    );
  });

  it("is null without a session, and calls nothing", async () => {
    const { run, api } = await setUp();
    let called = false;
    api(() => {
      called = true;

      return Response.json({});
    });

    expect(
      await run(
        Effect.flatMap(ClaviaClient, (clavia) => clavia.fetch(`${API}/reports`)),
        new Request(`${APP}/reports`),
      ),
    ).toStrictEqual(Exit.succeed(null));
    expect(called).toBe(false);
  });
});

describe("handle", () => {
  it("answers the core's routes as an HttpServerResponse", async () => {
    const { run } = await setUp();

    const exit = await run(
      Effect.flatMap(ClaviaClient, (clavia) => clavia.handle),
      new Request(`${APP}/auth/sign-in`),
    );

    expect(Exit.isSuccess(exit) ? exit.value.status : null).toBe(303);
  });
});

describe("the errors", () => {
  it("are the core's, one to one, with the same tags", () => {
    expect(fromCore(new core.SignInRefused("unreachable"))).toBeInstanceOf(SignInRefused);
    expect(fromCore(new core.StepUpRequired("urn:example:acr:mfa", 300))).toMatchObject({
      _tag: "StepUpRequired",
      acrValues: "urn:example:acr:mfa",
      maxAge: 300,
    });
    expect(fromCore(new core.ManagementError({ status: 409, title: "Conflict" }))).toBeInstanceOf(ManagementError);
    expect(fromCore(new Error("anything else"))).toBeNull();
  });

  it("render a token refusal as the core does", () => {
    const refusal = new core.TokenRefused("invalid_token", {
      scheme: "Bearer",
      resourceMetadata: `${API}/.well-known/oauth-protected-resource`,
      algs: ["ES256"],
    });
    const mapped = fromCore(refusal);

    expect(mapped).toBeInstanceOf(TokenRefused);
    expect((mapped as TokenRefused).response().headers.get("WWW-Authenticate")).toBe(
      refusal.response().headers.get("WWW-Authenticate"),
    );
  });
});
