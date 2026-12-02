import { kv } from "@vercel/kv";
import { v4 as uuidv4 } from "uuid";
import type { Fact } from "./types";

const INDEX_KEY = "facts:index";
const factKey = (id: string) => `fact:${id}`;

// Superseded (old) facts are removed automatically after 4 hours.
const SUPERSEDED_TTL_SECONDS = 4 * 60 * 60;

/**
 * Returns every fact that has not been superseded (current truth).
 * Sorted by fact_date descending (newest first).
 */
export async function getCurrentFacts(): Promise<Fact[]> {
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
 * Case-insensitive substring search over current facts.
 */
export async function searchFacts(query: string): Promise<Fact[]> {
  const current = await getCurrentFacts();
  const q = query.toLowerCase().trim();
  if (!q) return current;
  return current.filter((f) => f.fact.toLowerCase().includes(q));
}

/**
 * Creates a brand-new fact and adds its id to the index.
 */
export async function addFact(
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
export async function updateFact(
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
