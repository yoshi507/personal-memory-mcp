import { timingSafeEqual } from "crypto";

/**
 * Validates the Authorization: Bearer <token> header against MEMORY_TOKEN.
 * Returns true only when the token is present and matches exactly.
 * Never logs or returns the token value.
 */
export function isAuthorized(request: Request): boolean {
  const expected = process.env.MEMORY_TOKEN;
  if (!expected) {
    // Misconfigured deployment – reject everything
    return false;
  }

  const header = request.headers.get("authorization");
  if (!header || !header.startsWith("Bearer ")) {
    return false;
  }

  const provided = header.slice(7).trim();
  if (provided.length === 0) {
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
