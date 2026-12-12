import { timingSafeEqual } from "crypto";

/**
 * Validates the Authorization: Bearer <token> header against MEMORY_TOKEN.
 * Returns true only when the token is present and matches exactly.
 * Never logs or returns the token value.
 */
export function isAuthorized(request: Request): boolean {
  const header = request.headers.get("authorization");
  if (!header || !header.startsWith("Bearer ")) {
    return false;
  }
  return tokenMatches(header.slice(7).trim());
}

/** Timing-safe comparison of a candidate token against MEMORY_TOKEN. */
export function tokenMatches(provided: string): boolean {
  const expected = process.env.MEMORY_TOKEN;
  if (!expected || provided.length === 0) {
    // Misconfigured deployment – reject everything
    return false;
  }
  try {
    const a = Buffer.from(provided);
    const b = Buffer.from(expected);
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Admin UI session cookie. The cookie value is the MEMORY_TOKEN itself,
 * stored httpOnly so page JavaScript can never read it; it is only ever set
 * after the token has been presented to /api/admin/login, and only accepted
 * on /api/admin/* routes — the MCP endpoint still requires the Bearer
 * header, exactly as before.
 */
export const ADMIN_COOKIE = "memory_admin";

export function isAdminAuthorized(request: Request): boolean {
  if (isAuthorized(request)) return true;
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) return false;
  for (const part of cookieHeader.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === ADMIN_COOKIE) {
      try {
        return tokenMatches(decodeURIComponent(part.slice(eq + 1).trim()));
      } catch {
        return false;
      }
    }
  }
  return false;
}

export function adminCookieHeader(request: Request, maxAgeSeconds: number): string {
  const token = process.env.MEMORY_TOKEN ?? "";
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  const value = maxAgeSeconds > 0 ? encodeURIComponent(token) : "";
  return `${ADMIN_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAgeSeconds}${secure}`;
}
