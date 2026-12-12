import { adminCookieHeader, tokenMatches } from "@/lib/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SESSION_SECONDS = 8 * 60 * 60;

function json(body: unknown, status: number, extraHeaders: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...extraHeaders },
  });
}

/**
 * POST { token } -> sets the httpOnly admin session cookie.
 * The token is the same MEMORY_TOKEN the MCP endpoint uses; it is never
 * stored in page JavaScript or localStorage.
 */
export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON" }, 400);
  }
  const token =
    body && typeof body === "object" && "token" in body
      ? String((body as { token: unknown }).token ?? "")
      : "";
  if (!tokenMatches(token)) {
    return json({ error: "Unauthorized" }, 401);
  }
  return json({ ok: true }, 200, {
    "Set-Cookie": adminCookieHeader(request, SESSION_SECONDS),
  });
}

/** DELETE -> log out (clear the session cookie). */
export async function DELETE(request: Request) {
  return json({ ok: true }, 200, {
    "Set-Cookie": adminCookieHeader(request, 0),
  });
}
