import { kv } from "@vercel/kv";
import { createMemory, type KvLike } from "./memory-core";

/**
 * Production binding: the storage-agnostic logic in memory-core.ts running
 * on Vercel KV (Upstash Redis). The exported names/signatures are the same
 * as v1.0.0, plus deleteFact (1.1.0) and the paged readers (1.3.0).
 */
const memory = createMemory(kv as unknown as KvLike);

export const getCurrentFacts = memory.getCurrentFacts;
export const searchFacts = memory.searchFacts;
export const getProfilePage = memory.getProfilePage;
export const searchFactsPage = memory.searchFactsPage;
export const addFact = memory.addFact;
export const updateFact = memory.updateFact;
export const deleteFact = memory.deleteFact;
