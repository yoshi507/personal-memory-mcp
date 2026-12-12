import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { adminCookieHeader, isAdminAuthorized, isAuthorized } from "../lib/auth";
import { guardAdmin } from "../lib/admin-api";

const TOKEN = "test-token-not-a-real-secret";

function req(headers: Record<string, string> = {}, url = "https://example.test/api/admin/facts") {
  return new Request(url, { headers });
}

describe("auth", () => {
  beforeEach(() => {
    process.env.MEMORY_TOKEN = TOKEN;
  });
  afterEach(() => {
    delete process.env.MEMORY_TOKEN;
  });

  it("MCP Bearer auth unchanged: only the exact token passes", () => {
    expect(isAuthorized(req({ authorization: `Bearer ${TOKEN}` }))).toBe(true);
    expect(isAuthorized(req({ authorization: "Bearer wrong" }))).toBe(false);
    expect(isAuthorized(req())).toBe(false);
    expect(isAuthorized(req({ authorization: TOKEN }))).toBe(false);
  });

  it("rejects everything when MEMORY_TOKEN is unset", () => {
    delete process.env.MEMORY_TOKEN;
    expect(isAuthorized(req({ authorization: `Bearer ${TOKEN}` }))).toBe(false);
    expect(isAdminAuthorized(req({ cookie: `memory_admin=${TOKEN}` }))).toBe(false);
  });

  it("admin accepts Bearer or the httpOnly session cookie, nothing else", () => {
    expect(isAdminAuthorized(req({ authorization: `Bearer ${TOKEN}` }))).toBe(true);
    expect(isAdminAuthorized(req({ cookie: `memory_admin=${TOKEN}` }))).toBe(true);
    expect(isAdminAuthorized(req({ cookie: "memory_admin=wrong" }))).toBe(false);
    expect(isAdminAuthorized(req())).toBe(false);
    // Cookie alone must NOT authorize the MCP endpoint.
    expect(isAuthorized(req({ cookie: `memory_admin=${TOKEN}` }))).toBe(false);
  });

  it("session cookie is httpOnly, SameSite=Strict, Secure on https", () => {
    const header = adminCookieHeader(req({}, "https://example.test/api/admin/login"), 3600);
    expect(header).toContain("HttpOnly");
    expect(header).toContain("SameSite=Strict");
    expect(header).toContain("Secure");
    expect(header).toContain("Max-Age=3600");
  });

  it("admin mutations require the x-admin-request header (CSRF guard)", () => {
    expect(guardAdmin(req({ cookie: `memory_admin=${TOKEN}` }), true)?.status).toBe(403);
    expect(
      guardAdmin(
        req({ cookie: `memory_admin=${TOKEN}`, "x-admin-request": "1" }),
        true
      )
    ).toBeNull();
    expect(guardAdmin(req(), false)?.status).toBe(401);
    expect(guardAdmin(req({ cookie: `memory_admin=${TOKEN}` }), false)).toBeNull();
  });
});
