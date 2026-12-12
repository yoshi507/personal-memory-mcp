import { kv } from "@vercel/kv";
import { createMemory, type KvLike } from "./memory-core";

/**
 * Production binding: the storage-agnostic logic in memory-core.ts running
 * on Vercel KV (Upstash Redis). The exported names/signatures are the same
 * as v1.0.0, plus the new deleteFact.
 */
const memory = createMemory(kv as unknown as KvLike);

export const getCurrentFacts = memory.getCurrentFacts;
export const searchFacts = memory.searchFacts;
export const addFact = memory.addFact;
export const updateFact = memory.updateFact;
export const deleteFact = memory.deleteFact;
