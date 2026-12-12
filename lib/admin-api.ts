import { z } from "zod";
import { isAdminAuthorized } from "./auth";

/** Shared helpers for the /api/admin/* routes. */

export function adminJson(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders,
    },
  });
}

/**
 * Returns a 401/403 Response when the request may not proceed, else null.
 * Mutations additionally require the `x-admin-request: 1` header: a
 * cross-site form/fetch cannot set custom headers without a CORS preflight
 * (which this API never grants), so this plus SameSite=Strict blocks CSRF
 * against the cookie session.
 */
export function guardAdmin(request: Request, mutation: boolean): Response | null {
  if (!isAdminAuthorized(request)) {
    return adminJson({ error: "Unauthorized" }, 401);
  }
  if (mutation && request.headers.get("x-admin-request") !== "1") {
    return adminJson({ error: "Missing x-admin-request header" }, 403);
  }
  return null;
}

export const factInputSchema = z.object({
  fact: z.string().trim().min(1).max(10000),
  source: z.string().trim().min(1).max(500).default("admin UI"),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .default(() => new Date().toISOString().slice(0, 10)),
});

export async function parseFactInput(
  request: Request
): Promise<{ ok: true; value: z.infer<typeof factInputSchema> } | { ok: false; response: Response }> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return { ok: false, response: adminJson({ error: "Invalid JSON" }, 400) };
  }
  const parsed = factInputSchema.safeParse(body);
  if (!parsed.success) {
    return {
      ok: false,
      response: adminJson(
        { error: "Invalid fact", details: parsed.error.issues.map((i) => i.message) },
        400
      ),
    };
  }
  return { ok: true, value: parsed.data };
}
