import { addFact, getCurrentFacts, searchFacts } from "@/lib/memory";
import { adminJson, guardAdmin, parseFactInput } from "@/lib/admin-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/admin/facts[?q=...] — list current facts, or ranked search. */
export async function GET(request: Request) {
  const denied = guardAdmin(request, false);
  if (denied) return denied;

  const q = new URL(request.url).searchParams.get("q")?.trim();
  const facts = q ? await searchFacts(q) : await getCurrentFacts();
  return adminJson({ facts, count: facts.length });
}

/** POST /api/admin/facts { fact, source?, date? } — add a fact. */
export async function POST(request: Request) {
  const denied = guardAdmin(request, true);
  if (denied) return denied;

  const parsed = await parseFactInput(request);
  if (!parsed.ok) return parsed.response;

  const created = await addFact(parsed.value.fact, parsed.value.source, parsed.value.date);
  return adminJson({ fact: created }, 201);
}
