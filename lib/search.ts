import type { Fact } from "./types";

/**
 * Ranked full-text search over memory facts.
 *
 * This is deliberately NOT embedding/semantic search: the deployment has no
 * embedding-provider key configured (only MEMORY_TOKEN + KV), so rather than
 * adding a new paid/keyed dependency silently, search is upgraded from a
 * plain substring match to tokenised BM25-style ranking with light stemming,
 * prefix matching and an exact-phrase bonus.
 *
 * Backwards compatibility: the input is still a single free-text query and
 * the output is still an array of facts. Any fact that matched the old
 * case-insensitive substring search still matches (and is boosted to the
 * top); token matches that the old search would have missed (different word
 * order, plurals, partial words) are now returned too, ranked by relevance.
 * An empty query still returns everything, newest first.
 */

const STOPWORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from", "has",
  "have", "he", "her", "his", "i", "in", "is", "it", "its", "me", "my",
  "of", "on", "or", "she", "that", "the", "their", "they", "this", "to",
  "was", "we", "what", "when", "where", "who", "with", "you", "your",
]);

/** Lowercase, strip accents/punctuation, split into word tokens. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
}

/**
 * Very light suffix stemming so "playing"/"played"/"plays" all match "play".
 * Intentionally conservative: only common English inflections, and only on
 * words long enough that stripping cannot mangle a short word.
 */
export function stem(token: string): string {
  let t = token;
  if (t.length > 4 && t.endsWith("ies")) t = `${t.slice(0, -3)}y`;
  else if (t.length > 5 && t.endsWith("ing")) t = t.slice(0, -3);
  else if (t.length > 4 && t.endsWith("ed")) t = t.slice(0, -2);
  else if (t.length > 4 && t.endsWith("es")) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
  // Collapse a doubled final consonant left by -ing/-ed ("running" -> "runn" -> "run").
  if (t.length > 3 && t[t.length - 1] === t[t.length - 2] && !"aeiou".includes(t[t.length - 1])) {
    t = t.slice(0, -1);
  }
  return t;
}

function contentTokens(text: string): string[] {
  return tokenize(text)
    .filter((t) => !STOPWORDS.has(t))
    .map(stem);
}

export interface ScoredFact {
  fact: Fact;
  score: number;
}

/**
 * Rank `facts` against `query`. Returns only matching facts, most relevant
 * first; ties break by fact_date descending (the old ordering), so results
 * stay deterministic and familiar.
 */
export function rankFacts(facts: Fact[], query: string): Fact[] {
  const q = query.toLowerCase().trim();
  if (!q) return [...facts];

  const queryTokens = [...new Set(contentTokens(query))];
  // Query was only stopwords/punctuation (e.g. "the"): fall back to the old
  // substring behaviour so nothing that used to match stops matching.
  if (queryTokens.length === 0) {
    return facts.filter((f) => f.fact.toLowerCase().includes(q));
  }

  const docs = facts.map((fact) => {
    const tokens = contentTokens(fact.fact);
    const freq = new Map<string, number>();
    for (const t of tokens) freq.set(t, (freq.get(t) ?? 0) + 1);
    return { fact, tokens, freq };
  });

  const avgLen =
    docs.reduce((sum, d) => sum + d.tokens.length, 0) / Math.max(docs.length, 1) || 1;

  // Document frequency per query token (exact stem or prefix match).
  const docFreq = new Map<string, number>();
  for (const qt of queryTokens) {
    let df = 0;
    for (const d of docs) {
      if ([...d.freq.keys()].some((t) => t === qt || (qt.length >= 3 && t.startsWith(qt)))) df++;
    }
    docFreq.set(qt, df);
  }

  const K1 = 1.2;
  const B = 0.75;
  const scored: ScoredFact[] = [];

  for (const d of docs) {
    let score = 0;
    let matchedTokens = 0;

    for (const qt of queryTokens) {
      // Term frequency, counting prefix matches at half weight.
      let tf = d.freq.get(qt) ?? 0;
      if (qt.length >= 3) {
        for (const [t, count] of d.freq) {
          if (t !== qt && t.startsWith(qt)) tf += count * 0.5;
        }
      }
      if (tf === 0) continue;
      matchedTokens++;

      const df = docFreq.get(qt) ?? 0;
      const idf = Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
      const norm = 1 - B + B * (d.tokens.length / avgLen);
      score += idf * ((tf * (K1 + 1)) / (tf + K1 * norm));
    }

    const exactPhrase = d.fact.fact.toLowerCase().includes(q);
    if (exactPhrase) score += 10; // old substring matches always surface first

    if (score === 0) continue;
    // For longer queries, one stray common word is not a match — require at
    // least two distinct query tokens (exact-phrase matches are exempt, for
    // backwards compatibility with the old substring search).
    if (!exactPhrase && queryTokens.length >= 3 && matchedTokens < 2) continue;

    // Reward covering more of the query.
    score *= 0.5 + 0.5 * (matchedTokens / queryTokens.length);
    scored.push({ fact: d.fact, score });
  }

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.fact.fact_date !== b.fact.fact_date) {
      return a.fact.fact_date < b.fact.fact_date ? 1 : -1;
    }
    return a.fact.id < b.fact.id ? -1 : 1;
  });

  return scored.map((s) => s.fact);
}
