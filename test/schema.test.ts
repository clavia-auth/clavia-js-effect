// The schemas the core's values are decoded with: what an older core gives still decodes.

import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { AccessToken } from "../src/index.js";

const decode = Schema.decodeUnknownSync(AccessToken);

const token = {
  sub: null,
  clientId: "reports-app",
  scopes: ["read:reports"],
  authTime: null,
  acr: null,
  jkt: null,
  expiresAt: 1_800_000_000,
  checkedBy: "jwt",
  claims: { sub: "reports-app", client_id: "reports-app" },
};

describe("AccessToken", () => {
  it("decodes machine when the core gives it", () => {
    expect(decode({ ...token, machine: true }).machine).toBe(true);
    expect(decode({ ...token, machine: false }).machine).toBe(false);
  });

  it("decodes a token from a core that doesn't give machine yet", () => {
    expect(decode(token).machine).toBeUndefined();
  });

  it("refuses a machine that isn't a boolean", () => {
    expect(() => decode({ ...token, machine: "yes" })).toThrow();
  });
});
