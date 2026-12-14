import { v4 as uuidv4 } from "uuid";
import type { Fact } from "./types";
import { rankFacts } from "./search";
import { paginate, type Page, type PaginationParams } from "./pagination";

/**
 * Storage-agnostic memory logic. `lib/memory.ts` binds this to Vercel KV;
 * tests bind it to an in-memory fake, so no test ever touches real data.
 *
 * Data layout (unchanged from v1.0.0 — no migration, existing facts keep
 * working exactly as before):
 *   - `facts:index`  list of fact ids, newest first
 *   - `fact:<id>`    one JSON fact per key
 * Superseded facts get a 4-hour TTL and then disappear on their own.
 */

export interface KvLike {
  lrange<T>(key: string, start: number, stop: number): Promise<T[] | null>;
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, options?: { ex: number }): Promise<unknown>;
  lpush(key: string, value: string): Promise<unknown>;
  lrem(key: string, count: number, value: string): Promise<unknown>;
  del(key: string): Promise<unknown>;
  pipeline(): {
    get<T>(key: string): unknown;
    exec(): Promise<unknown[]>;
  };
}

const INDEX_KEY = "facts:index";
const factKey = (id: string) => `fact:${id}`;

// Superseded (old) facts are removed automatically after 4 hours.
const SUPERSEDED_TTL_SECONDS = 4 * 60 * 60;

export function createMemory(kv: KvLike) {
  /**
   * Returns every fact that has not been superseded (current truth).
   * Sorted by fact_date descending (newest first).
   */
  async function getCurrentFacts(): Promise<Fact[]> {
    const ids = (await kv.lrange<string>(INDEX_KEY, 0, -1)) ?? [];
    if (ids.length === 0) return [];

    const pipeline = kv.pipeline();
    for (const id of ids) {
      pipeline.get<Fact>(factKey(id));
    }
    const results = await pipeline.exec();

    const facts: Fact[] = [];
    const staleIds: string[] = [];
    // results[i] is the fact for ids[i]: a pipeline keeps call order.
    for (let i = 0; i < ids.length; i++) {
      const item = results[i];
      if (item === null || item === undefined) {
        // The fact key is gone: its TTL elapsed (superseded fact) or it was
        // removed outside deleteFact. Drop the dead id from the index so the
        // index cannot grow forever. lrem is idempotent, so concurrent
        // readers pruning the same ids are harmless.
        staleIds.push(ids[i]);
        continue;
      }
      if (typeof item === "object" && "id" in item) {
        const f = item as Fact;
        if (f.superseded_by === null) {
          facts.push(f);
        }
      }
    }

    if (staleIds.length > 0) {
      await Promise.all(staleIds.map((id) => kv.lrem(INDEX_KEY, 0, id)));
    }

    // newest fact_date first
    facts.sort((a, b) => (a.fact_date < b.fact_date ? 1 : a.fact_date > b.fact_date ? -1 : 0));
    return facts;
  }

  /**
   * Ranked search over current facts (see lib/search.ts). Same input and
   * output shape as the original substring search; results are now ordered
   * by relevance and token/plural/prefix matches are included.
   */
  async function searchFacts(query: string): Promise<Fact[]> {
    const current = await getCurrentFacts();
    return rankFacts(current, query);
  }

  /**
   * One page of the profile (newest first), for clients that truncate
   * large tool results. See lib/pagination.ts for clamping/defaults.
   */
  async function getProfilePage(params: PaginationParams): Promise<Page<Fact>> {
    return paginate(await getCurrentFacts(), params);
  }

  /** One page of ranked search results; ranking order is preserved. */
  async function searchFactsPage(
    query: string,
    params: PaginationParams
  ): Promise<Page<Fact>> {
    return paginate(await searchFacts(query), params);
  }

  /** Creates a brand-new fact and adds its id to the index. */
  async function addFact(
    factText: string,
    source: string,
    factDate: string
  ): Promise<Fact> {
    const now = new Date().toISOString();
    const id = uuidv4();

    const fact: Fact = {
      id,
      fact: factText.trim(),
      source: source.trim(),
      fact_date: factDate,
      created_at: now,
      updated_at: now,
      superseded_by: null,
    };

    // Store the fact, THEN push its id onto the index (newest at head).
    // Strictly ordered so an index entry never exists before its fact:
    // index pruning only removes ids whose fact key is missing.
    await kv.set(factKey(id), fact);
    await kv.lpush(INDEX_KEY, id);

    return fact;
  }

  /**
   * Soft-update: create a new fact and mark the old one as superseded.
   * The superseded fact expires automatically after 4 hours.
   */
  async function updateFact(
    oldId: string,
    newFactText: string,
    source: string,
    factDate: string
  ): Promise<{ old: Fact; neu: Fact }> {
    const oldKey = factKey(oldId);
    const old = await kv.get<Fact>(oldKey);

    if (!old) {
      throw new Error(`Fact not found: ${oldId}`);
    }
    if (old.superseded_by !== null) {
      throw new Error(`Fact ${oldId} is already superseded by ${old.superseded_by}`);
    }

    const now = new Date().toISOString();
    const newId = uuidv4();

    const neu: Fact = {
      id: newId,
      fact: newFactText.trim(),
      source: source.trim(),
      fact_date: factDate,
      created_at: now,
      updated_at: now,
      superseded_by: null,
    };

    // Mark old as superseded; KV deletes it 4 hours later.
    // Built from `current` below, the freshest copy we have seen.
    const updatedOld = (current: Fact): Fact => ({
      ...current,
      updated_at: now,
      superseded_by: newId,
    });

    // Write the NEW fact first. Until the old one is marked superseded the
    // data is never at risk: if anything fails, the old fact is still live
    // and the half-made new one is rolled back. The old order (mark old,
    // then write new) could lose the fact for good when the second write
    // failed, because the marked-old copy expires after 4h.
    await kv.set(factKey(newId), neu);

    try {
      // Optimistic concurrency: re-read the old fact and only supersede it
      // if it is still live. Two writers updating the same fact cannot both
      // win silently; the loser rolls back and gets an error.
      const current = await kv.get<Fact>(oldKey);
      if (!current) {
        throw new Error(`Fact not found: ${oldId}`);
      }
      if (current.superseded_by !== null) {
        throw new Error(`Fact ${oldId} is already superseded by ${current.superseded_by}`);
      }
      await kv.set(oldKey, updatedOld(current), { ex: SUPERSEDED_TTL_SECONDS });
    } catch (err) {
      // Best effort: leave no orphan new fact behind.
      await kv.del(factKey(newId)).catch(() => {});
      throw err;
    }

    // Index push last, after the new fact is durably stored and the old one
    // superseded, for the same pruning invariant as addFact.
    await kv.lpush(INDEX_KEY, newId);

    return { old: updatedOld(old), neu };
  }

  /**
   * Hard-delete a fact: removes the fact itself and its index entry, so it
   * no longer appears in get_profile / search_memory / the admin UI.
   * Unlike update_memory there is no grace period — this is permanent.
   * Throws if the id does not exist (including already-deleted ids), so a
   * caller can never mistake a no-op for a successful deletion.
   */
  async function deleteFact(id: string): Promise<Fact> {
    const key = factKey(id);
    const existing = await kv.get<Fact>(key);
    if (!existing) {
      throw new Error(`Fact not found: ${id}`);
    }

    await Promise.all([
      kv.del(key),
      kv.lrem(INDEX_KEY, 0, id), // count 0 = remove every occurrence
    ]);

    return existing;
  }

  return {
    getCurrentFacts,
    searchFacts,
    getProfilePage,
    searchFactsPage,
    addFact,
    updateFact,
    deleteFact,
  };
}

export type Memory = ReturnType<typeof createMemory>;
