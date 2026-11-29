// Sign-in with @clavia-auth/effect, against Clavia as it is deployed: the Effect application of examples/app,
// driven by a real browser through Clavia's own pages (clavia's docs/design/sdks.md §7, §8, §9 slice 8). Nothing
// here is faked. Needs `npm run build` first, Playwright's Chromium, and a Redis at CLAVIA_E2E_REDIS_URL.

import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";

import type { BrowserContext, Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { launchBrowser, type StackBrowser } from "./support/browser.js";
import { type Example, freePort, startExample } from "./support/example.js";
import { address, caPath, DOMAIN, httpsPort, ISSUER, management } from "./support/stack.js";

const redisUrl = process.env.CLAVIA_E2E_REDIS_URL;
const HOUR = 3600;

describe.skipIf(redisUrl === undefined || redisUrl === "")("sign-in with Effect, on Clavia's stack", () => {
  const api = management();
  const person = {
    email: `e2e-${randomBytes(6).toString("hex")}@${DOMAIN}`,
    password: `pw-${randomBytes(12).toString("hex")}`,
    name: "Ada Effect",
  };
  /**
   * Three processes of one application, on one Redis with one session key. `later` and `latest` add 12 and 18
   * hours to their clock (CLAVIA_EXAMPLE_CLOCK_OFFSET): the access token is due to them, not to `app`. The browser
   * sends its `localhost` cookies to every port, so the one session is seen by all three.
   */
  let app: Example;
  let later: Example;
  let latest: Example;
  let context: BrowserContext;
  let page: Page;
  /** What afterAll undoes, newest first. */
  const cleanup: (() => unknown)[] = [];

  beforeAll(async () => {
    if (!existsSync("dist/index.js")) {
      throw new Error("Build first: `npm run build`.");
    }
    const [appPort, laterPort, latestPort] = [await freePort(), await freePort(), await freePort()];
    const appUrl = `http://localhost:${String(appPort)}`;

    const user = await api.users.create({ ...person, email_verified: true });
    cleanup.push(() => api.users.delete(user.id));
    const client = await api.clients.create({
      name: `Effect example ${randomBytes(4).toString("hex")}`,
      client_type: "confidential",
      token_endpoint_auth_method: "client_secret_basic",
      redirect_uris: [`${appUrl}/auth/callback`],
      post_logout_redirect_uris: [`${appUrl}/`],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      is_first_party: true,
      connections: ["password"],
    });
    cleanup.push(() => api.clients.delete(client.client_id));
    if (client.client_secret === null) {
      throw new Error("A confidential client came back without a secret.");
    }

    const env = {
      CLAVIA_ISSUER: ISSUER,
      CLAVIA_CLIENT_ID: client.client_id,
      CLAVIA_CLIENT_SECRET: client.client_secret,
      // Every process is the application at appUrl: the same redirect URI, the same origin for sign-out.
      CLAVIA_APP_URL: appUrl,
      CLAVIA_SESSION_KEY: randomBytes(32).toString("base64url"),
      REDIS_URL: redisUrl ?? "",
      CLAVIA_EXAMPLE_CONNECT_TO: `${address}:${httpsPort}`,
      CLAVIA_EXAMPLE_CA: caPath,
    };
    const script = "examples/app/server.ts";
    [app, later, latest] = await Promise.all([
      startExample({ ...env, CLAVIA_EXAMPLE_CLOCK_OFFSET: "0" }, appPort, script),
      startExample({ ...env, CLAVIA_EXAMPLE_CLOCK_OFFSET: String(12 * HOUR) }, laterPort, script),
      startExample({ ...env, CLAVIA_EXAMPLE_CLOCK_OFFSET: String(18 * HOUR) }, latestPort, script),
    ]);
    cleanup.push(
      () => app.process.kill(),
      () => later.process.kill(),
      () => latest.process.kill(),
    );
    const stack: StackBrowser = await launchBrowser();
    cleanup.push(() => stack.close());
    context = await stack.browser.newContext();
    page = await context.newPage();
  });

  afterAll(async () => {
    for (const undo of cleanup.reverse()) {
      await Promise.resolve()
        .then(undo)
        .catch(() => undefined);
    }
  });

  it("signs in through Clavia's pages, and shows the person from the session", async () => {
    await page.goto(`${app.url}/`);
    await page.getByRole("link", { name: "Sign in" }).click();

    await page.waitForURL((url) => url.hostname === `auth.${DOMAIN}`);
    await page.locator('input[name="email"]').fill(person.email);
    await page.locator('input[name="password"]').fill(person.password);
    await page.locator('input[name="password"]').press("Enter");

    await page.waitForURL(`${app.url}/`);
    expect(await page.locator("#person").textContent()).toContain(person.name);
    const cookies = await context.cookies(app.url);
    expect(cookies.length).toBeGreaterThan(0);
    expect(cookies.every((cookie) => cookie.httpOnly && cookie.sameSite === "Lax")).toBe(true);
  });

  it("makes one refresh for twenty fibres asking at once, across processes, and the session survives", async () => {
    const before = await fingerprints(app);
    expect(new Set(before).size).toBe(1);
    expect(before[0]).not.toBe("none");

    // To `later`, the token is due: twenty fibres ask for it at once.
    const refreshed = await fingerprints(later);
    expect(refreshed).toHaveLength(20);
    // A second refresh would show a second token; a replay would end the session ("none").
    expect(new Set(refreshed).size).toBe(1);
    expect(refreshed[0]).not.toBe(before[0]);
    expect(refreshed[0]).not.toBe("none");

    // The other process takes the new token from the store, and refreshes nothing.
    expect(new Set(await fingerprints(app))).toEqual(new Set(refreshed));

    // The refresh family is still good: Clavia revokes all of it on a replay.
    const again = await fingerprints(latest);
    expect(new Set(again).size).toBe(1);
    expect(again[0]).not.toBe(refreshed[0]);
    expect(again[0]).not.toBe("none");
  });

  it("signs out at Clavia too, and the session is gone", async () => {
    const visited: string[] = [];
    page.on("request", (request) => visited.push(request.url()));
    await page.goto(`${app.url}/`);
    await page.getByRole("button", { name: "Sign out" }).click();

    await page.waitForURL((url) => url.origin === app.url && url.pathname === "/");
    expect(await page.locator("body").textContent()).toContain("Signed out.");
    expect(visited.some((url) => url.startsWith(`${ISSUER}/oidc/logout?`))).toBe(true);
    expect(await context.cookies(app.url)).toEqual([]);
  });

  /** The fingerprints the twenty fibres of /tokens show, in the browser that signed in. */
  async function fingerprints(example: Example): Promise<string[]> {
    await page.goto(`${example.url}/tokens`);

    return page.locator(".fingerprint").allTextContents();
  }
});
