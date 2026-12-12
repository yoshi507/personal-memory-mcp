import { v4 as uuidv4 } from "uuid";
import type { Fact } from "./types";
import { rankFacts } from "./search";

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
    for (const item of results) {
      if (item && typeof item === "object" && "id" in item) {
        const f = item as Fact;
        if (f.superseded_by === null) {
          facts.push(f);
        }
      }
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

    // Store the fact and push its id onto the index (newest at head)
    await Promise.all([
      kv.set(factKey(id), fact),
      kv.lpush(INDEX_KEY, id),
    ]);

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

    // Mark old as superseded; KV deletes it 4 hours later
    const updatedOld: Fact = {
      ...old,
      updated_at: now,
      superseded_by: newId,
    };

    await Promise.all([
      kv.set(oldKey, updatedOld, { ex: SUPERSEDED_TTL_SECONDS }),
      kv.set(factKey(newId), neu),
      kv.lpush(INDEX_KEY, newId),
    ]);

    return { old: updatedOld, neu };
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

  return { getCurrentFacts, searchFacts, addFact, updateFact, deleteFact };
}

export type Memory = ReturnType<typeof createMemory>;
