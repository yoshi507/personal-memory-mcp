import { deleteFact, updateFact } from "@/lib/memory";
import { adminJson, guardAdmin, parseFactInput } from "@/lib/admin-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * PATCH /api/admin/facts/<id> { fact, source?, date? }
 * Edit uses the same semantics as update_memory: a new fact is created and
 * the old one is superseded (kept 4 hours), so an admin typo-fix never
 * silently rewrites history in place.
 */
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = guardAdmin(request, true);
  if (denied) return denied;

  const { id } = await params;
  if (!UUID_RE.test(id)) return adminJson({ error: "Invalid fact id" }, 400);

  const parsed = await parseFactInput(request);
  if (!parsed.ok) return parsed.response;

  try {
    const { old, neu } = await updateFact(
      id,
      parsed.value.fact,
      parsed.value.source,
      parsed.value.date
    );
    return adminJson({ superseded: old, fact: neu });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Update failed";
    return adminJson({ error: message }, message.startsWith("Fact not found") ? 404 : 409);
  }
}

/** DELETE /api/admin/facts/<id> — permanently delete a fact. */
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const denied = guardAdmin(request, true);
  if (denied) return denied;

  const { id } = await params;
  if (!UUID_RE.test(id)) return adminJson({ error: "Invalid fact id" }, 400);

  try {
    const deleted = await deleteFact(id);
    return adminJson({ deleted: true, fact: deleted });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Delete failed";
    return adminJson({ error: message }, message.startsWith("Fact not found") ? 404 : 500);
  }
}
