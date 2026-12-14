import { describe, expect, it } from "vitest";
import { createMemory, type KvLike } from "../lib/memory-core";
import { rankFacts, stem, tokenize } from "../lib/search";
import type { Fact } from "../lib/types";

/** In-memory KV fake — tests never touch the real store or real facts. */
function fakeKv(): KvLike & { dump: () => Map<string, unknown> } {
  const store = new Map<string, unknown>();
  const lists = new Map<string, string[]>();
  return {
    dump: () => store,
    async lrange<T>(key: string, start: number, stop: number): Promise<T[]> {
      const list = lists.get(key) ?? [];
      return list.slice(start, stop === -1 ? undefined : stop + 1) as T[];
    },
    async get<T>(key: string): Promise<T | null> {
      return (store.get(key) as T) ?? null;
    },
    async set(key: string, value: unknown) {
      store.set(key, value);
      return "OK";
    },
    async lpush(key: string, value: string) {
      const list = lists.get(key) ?? [];
      list.unshift(value);
      lists.set(key, list);
      return list.length;
    },
    async lrem(key: string, _count: number, value: string) {
      const list = (lists.get(key) ?? []).filter((v) => v !== value);
      lists.set(key, list);
      return 1;
    },
    async del(key: string) {
      return store.delete(key) ? 1 : 0;
    },
    pipeline() {
      const ops: Array<() => Promise<unknown>> = [];
      return {
        get<T>(key: string) {
          ops.push(async () => (store.get(key) as T) ?? null);
          return this;
        },
        async exec() {
          return Promise.all(ops.map((op) => op()));
        },
      };
    },
  };
}

function fact(id: string, text: string, date = "2026-01-01"): Fact {
  return {
    id,
    fact: text,
    source: "test",
    fact_date: date,
    created_at: `${date}T00:00:00.000Z`,
    updated_at: `${date}T00:00:00.000Z`,
    superseded_by: null,
  };
}

describe("existing tools keep their behaviour", () => {
  it("add_memory + get_profile round-trip, newest first", async () => {
    const mem = createMemory(fakeKv());
    const a = await mem.addFact("Oliver likes Linux", "test", "2026-01-01");
    await mem.addFact("Oliver likes gaming", "test", "2026-02-01");
    const profile = await mem.getCurrentFacts();
    expect(profile.map((f) => f.fact)).toEqual([
      "Oliver likes gaming",
      "Oliver likes Linux",
    ]);
    expect(a.superseded_by).toBeNull();
    expect(a.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("update_memory supersedes and hides the old fact", async () => {
    const mem = createMemory(fakeKv());
    const a = await mem.addFact("Old fact", "test", "2026-01-01");
    const { old, neu } = await mem.updateFact(a.id, "New fact", "test", "2026-01-02");
    expect(old.superseded_by).toBe(neu.id);
    expect((await mem.getCurrentFacts()).map((f) => f.fact)).toEqual(["New fact"]);
    await expect(mem.updateFact(a.id, "Again", "test", "2026-01-03")).rejects.toThrow(
      /already superseded/
    );
    await expect(
      mem.updateFact("00000000-0000-4000-8000-000000000000", "x", "test", "2026-01-03")
    ).rejects.toThrow(/Fact not found/);
  });
});

describe("delete_memory", () => {
  it("permanently removes a fact from profile and search", async () => {
    const kv = fakeKv();
    const mem = createMemory(kv);
    const keep = await mem.addFact("Keep this fact about Linux", "test", "2026-01-01");
    const drop = await mem.addFact("Throwaway fact about Linux", "test", "2026-01-02");

    const deleted = await mem.deleteFact(drop.id);
    expect(deleted.id).toBe(drop.id);

    expect((await mem.getCurrentFacts()).map((f) => f.id)).toEqual([keep.id]);
    expect((await mem.searchFacts("Linux")).map((f) => f.id)).toEqual([keep.id]);
    expect(kv.dump().has(`fact:${drop.id}`)).toBe(false);
  });

  it("throws for unknown or already-deleted ids instead of silently succeeding", async () => {
    const mem = createMemory(fakeKv());
    const a = await mem.addFact("Soon gone", "test", "2026-01-01");
    await mem.deleteFact(a.id);
    await expect(mem.deleteFact(a.id)).rejects.toThrow(/Fact not found/);
    await expect(
      mem.deleteFact("00000000-0000-4000-8000-000000000000")
    ).rejects.toThrow(/Fact not found/);
  });

  it("does not disturb other facts or the index order", async () => {
    const mem = createMemory(fakeKv());
    const a = await mem.addFact("First", "test", "2026-01-01");
    const b = await mem.addFact("Second", "test", "2026-01-02");
    const c = await mem.addFact("Third", "test", "2026-01-03");
    await mem.deleteFact(b.id);
    expect((await mem.getCurrentFacts()).map((f) => f.id)).toEqual([c.id, a.id]);
  });
});

describe("index pruning", () => {
  it("drops expired fact ids from the index so it cannot grow forever", async () => {
    const kv = fakeKv();
    const mem = createMemory(kv);
    const gone = await mem.addFact("Expired fact", "test", "2026-01-01");
    const keep = await mem.addFact("Live fact", "test", "2026-01-02");

    // Simulate the 4h TTL having elapsed on the expired fact's key.
    kv.dump().delete(`fact:${gone.id}`);

    // Still works, only the live fact comes back...
    expect((await mem.getCurrentFacts()).map((f) => f.id)).toEqual([keep.id]);
    // ...and the index itself was pruned, not just filtered.
    expect(await kv.lrange<string>("facts:index", 0, -1)).toEqual([keep.id]);
  });

  it("prunes many stale ids in one pass and keeps live ones", async () => {
    const kv = fakeKv();
    const mem = createMemory(kv);
    const keep = await mem.addFact("Only survivor", "test", "2026-01-01");
    const stale = await mem.addFact("One", "test", "2026-01-01");
    await mem.addFact("Two", "test", "2026-01-01");
    await mem.addFact("Three", "test", "2026-01-01");

    // One key was hard-deleted by deleteFact, the other two expire via TTL.
    await mem.deleteFact(stale.id);
    const dump = kv.dump();
    for (const [key] of dump) {
      if (key.startsWith("fact:") && !key.endsWith(keep.id)) dump.delete(key);
    }

    expect((await mem.getCurrentFacts()).map((f) => f.id)).toEqual([keep.id]);
    expect(await kv.lrange<string>("facts:index", 0, -1)).toEqual([keep.id]);
  });
});

describe("updateFact failure safety", () => {
  it("never loses the old fact when the supersede write fails", async () => {
    const kv = fakeKv();
    const mem = createMemory(kv);
    const made = await mem.addFact("Favourite editor is VSCodium", "chat", "2026-01-01");

    // Break writes of the OLD fact's key (the supersede step), like a KV
    // outage mid-update. The old order of operations lost the fact here.
    const realSet = kv.set.bind(kv);
    (kv as { set: KvLike["set"] }).set = async (key: string, value: unknown, opts?: { ex: number }) => {
      if (key === `fact:${made.id}`) {
        throw new Error("KV write failed");
      }
      return realSet(key, value, opts);
    };

    await expect(mem.updateFact(made.id, "Favourite editor is Neovim", "chat", "2026-01-02"))
      .rejects.toThrow("KV write failed");

    (kv as { set: KvLike["set"] }).set = realSet;

    // The original fact is still live and readable.
    const facts = await mem.getCurrentFacts();
    expect(facts).toHaveLength(1);
    expect(facts[0].fact).toBe("Favourite editor is VSCodium");
    expect(facts[0].superseded_by).toBeNull();

    // No orphan new fact was left behind.
    const orphans = [...kv.dump().keys()].filter(
      (k) => k.startsWith("fact:") && k !== `fact:${made.id}`
    );
    expect(orphans).toEqual([]);
  });

  it("refuses a second update of the same fact and keeps the first winner", async () => {
    const kv = fakeKv();
    const mem = createMemory(kv);
    const made = await mem.addFact("Uses Morphy", "chat", "2026-01-01");
    await mem.updateFact(made.id, "Uses Morphy daily", "chat", "2026-01-02");

    await expect(mem.updateFact(made.id, "Uses Morphy sometimes", "chat", "2026-01-03"))
      .rejects.toThrow("already superseded");

    // Winner's text stands, and only one live fact exists.
    const facts = await mem.getCurrentFacts();
    expect(facts).toHaveLength(1);
    expect(facts[0].fact).toBe("Uses Morphy daily");
  });
});

describe("ranked search (backwards compatible)", () => {
  const facts = [
    fact("1", "Oliver plays Microsoft Flight Simulator 2024", "2026-01-03"),
    fact("2", "Oliver is playing trampoline club games on Fridays", "2026-01-02"),
    fact("3", "The Acer laptop runs Linux Mint", "2026-01-01"),
    fact("4", "Linux is installed on the old laptop and the laptop is slow", "2026-01-04"),
  ];

  it("empty query returns everything (old behaviour)", () => {
    expect(rankFacts(facts, "")).toHaveLength(4);
    expect(rankFacts(facts, "   ")).toHaveLength(4);
  });

  it("exact substring matches still match and rank first (old behaviour)", () => {
    const results = rankFacts(facts, "flight simulator");
    expect(results[0].id).toBe("1");
  });

  it("is case-insensitive", () => {
    expect(rankFacts(facts, "LINUX").map((f) => f.id)).toContain("3");
  });

  it("matches different word order and plurals the old search missed", () => {
    // Old substring search for "laptops linux" would find nothing.
    const results = rankFacts(facts, "laptops linux");
    expect(results.map((f) => f.id)).toEqual(expect.arrayContaining(["3", "4"]));
    // Stemming: "playing" query matches "plays".
    expect(rankFacts(facts, "playing").map((f) => f.id)).toContain("1");
  });

  it("ranks higher term frequency / relevance first", () => {
    const results = rankFacts(facts, "laptop");
    expect(results[0].id).toBe("4"); // mentions laptop twice
  });

  it("prefix matches partial words", () => {
    expect(rankFacts(facts, "trampol").map((f) => f.id)).toEqual(["2"]);
  });

  it("returns nothing for unrelated queries", () => {
    expect(rankFacts(facts, "submarine")).toEqual([]);
  });

  it("searchFacts through the store uses ranking", async () => {
    const mem = createMemory(fakeKv());
    await mem.addFact("Cats are great", "test", "2026-01-01");
    await mem.addFact("Dogs are great too", "test", "2026-01-02");
    expect((await mem.searchFacts("cat")).map((f) => f.fact)).toEqual(["Cats are great"]);
  });
});

describe("tokenize/stem", () => {
  it("tokenizes punctuation and accents", () => {
    expect(tokenize("Café, Linux-Mint!")).toEqual(["cafe", "linux", "mint"]);
  });
  it("stems common inflections", () => {
    expect(stem("playing")).toBe(stem("plays"));
    expect(stem("running")).toBe("run");
    expect(stem("laptops")).toBe("laptop");
    expect(stem("linux")).toBe("linux");
  });
});

describe("pagination (1.3.0)", () => {
  async function seeded(count: number) {
    const mem = createMemory(fakeKv());
    for (let i = 1; i <= count; i++) {
      await mem.addFact(
        `Fact number ${i} about Linux`,
        "test",
        `2026-01-${String(i).padStart(2, "0")}`
      );
    }
    return mem;
  }

  it("pages the profile newest-first with metadata", async () => {
    const mem = await seeded(5);
    const page1 = await mem.getProfilePage({ limit: 2, offset: 0 });
    expect(page1.items.map((f) => f.fact)).toEqual([
      "Fact number 5 about Linux",
      "Fact number 4 about Linux",
    ]);
    expect(page1).toMatchObject({
      total: 5,
      returned: 2,
      offset: 0,
      limit: 2,
      has_more: true,
      next_offset: 2,
    });

    const page3 = await mem.getProfilePage({ limit: 2, offset: page1.next_offset! + 2 });
    expect(page3.items.map((f) => f.fact)).toEqual(["Fact number 1 about Linux"]);
    expect(page3).toMatchObject({ returned: 1, has_more: false, next_offset: null });
  });

  it("walking next_offset visits every fact exactly once", async () => {
    const mem = await seeded(7);
    const seen: string[] = [];
    let offset: number | null = 0;
    while (offset !== null) {
      const page = await mem.getProfilePage({ limit: 3, offset });
      seen.push(...page.items.map((f) => f.id));
      offset = page.next_offset;
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect(seen).toEqual((await mem.getCurrentFacts()).map((f) => f.id));
  });

  it("offset beyond the end returns an empty final page, not an error", async () => {
    const mem = await seeded(3);
    const page = await mem.getProfilePage({ limit: 10, offset: 999 });
    expect(page.items).toEqual([]);
    expect(page).toMatchObject({
      total: 3,
      returned: 0,
      offset: 999,
      has_more: false,
      next_offset: null,
    });
  });

  it("clamps limit/offset instead of rejecting them", async () => {
    const mem = await seeded(3);
    expect((await mem.getProfilePage({ limit: 0 })).limit).toBe(1);
    expect((await mem.getProfilePage({ limit: -5 })).limit).toBe(1);
    expect((await mem.getProfilePage({ limit: 100000 })).limit).toBe(100);
    expect((await mem.getProfilePage({ limit: 2.9 })).limit).toBe(2);
    expect((await mem.getProfilePage({ offset: -10 })).offset).toBe(0);
    expect((await mem.getProfilePage({ offset: 1.7 })).offset).toBe(1);
    // Non-finite values fall back to defaults (limit 20, offset 0).
    const nan = await mem.getProfilePage({ limit: NaN, offset: Infinity });
    expect(nan).toMatchObject({ limit: 20, offset: 0, returned: 3 });
  });

  it("defaults: offset-only paging uses limit 20", async () => {
    const mem = await seeded(3);
    const page = await mem.getProfilePage({ offset: 1 });
    expect(page).toMatchObject({ limit: 20, offset: 1, returned: 2, total: 3 });
  });

  it("no-params behaviour is unchanged (bare full list)", async () => {
    const mem = await seeded(3);
    expect(await mem.getCurrentFacts()).toHaveLength(3);
    expect(await mem.searchFacts("Linux")).toHaveLength(3);
  });

  it("pages search results in ranked order", async () => {
    const mem = createMemory(fakeKv());
    await mem.addFact("Linux on the laptop", "test", "2026-01-01");
    await mem.addFact("Linux Linux Linux everywhere", "test", "2026-01-02");
    await mem.addFact("Cats are great", "test", "2026-01-03");
    await mem.addFact("More Linux notes", "test", "2026-01-04");

    const all = await mem.searchFacts("Linux");
    const page1 = await mem.searchFactsPage("Linux", { limit: 2, offset: 0 });
    expect(page1.total).toBe(all.length);
    expect(page1.items.map((f) => f.id)).toEqual(all.slice(0, 2).map((f) => f.id));
    expect(page1.has_more).toBe(true);

    const page2 = await mem.searchFactsPage("Linux", {
      limit: 2,
      offset: page1.next_offset!,
    });
    expect(page2.items.map((f) => f.id)).toEqual(all.slice(2).map((f) => f.id));
    expect(page2.has_more).toBe(false);
    expect(page2.next_offset).toBeNull();
  });

  it("search page with no matches is an empty final page", async () => {
    const mem = await seeded(2);
    const page = await mem.searchFactsPage("submarine", { limit: 5, offset: 0 });
    expect(page).toMatchObject({ total: 0, returned: 0, has_more: false, next_offset: null });
  });
});
