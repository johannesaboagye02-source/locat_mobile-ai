/**
 * High-sensitivity ASR & spelling error recovery engine for English + Asante Twi.
 * Combines:
 *  - Ghanaian phonetic encoding (handles c/k, f/ph, l/r, b/p, d/t, ɛ/e/a, ɔ/o/u, y/i)
 *  - Damerau-Levenshtein similarity (insertions, deletions, substitutions, transpositions)
 *  - Character bigram/trigram Dice similarity (handles scrambled or clipped words)
 *  - Adjacent token merging (recovers ASR splits like "to mato", "ma ket", "trans port")
 */

import { editDistance, normalizeText } from "./nlp.js";

export interface CandidateItem<T = unknown> {
  id: string;
  label: string;
  aliases: string[];
  payload: T;
  priority?: number;
}

export interface ScoredMatch<T = unknown> {
  item: CandidateItem<T>;
  score: number;
  matchedAlias: string;
  matchedInput: string;
}

const PHONETIC_CACHE = new Map<string, string>();
const BIGRAM_CACHE = new Map<string, Set<string>>();
const TRIGRAM_CACHE = new Map<string, Set<string>>();

/**
 * Phonetic key tuned for English + Akan/Twi ASR confusions.
 */
export function phoneticKey(raw: string): string {
  const cached = PHONETIC_CACHE.get(raw);
  if (cached !== undefined) return cached;

  let s = normalizeText(raw, true).replace(/\s+/g, "");
  if (!s) {
    PHONETIC_CACHE.set(raw, "");
    return "";
  }

  s = s
    .replace(/ph/g, "f")
    .replace(/ck/g, "k")
    .replace(/qu/g, "k")
    .replace(/ch/g, "c")
    .replace(/sh/g, "s")
    .replace(/th/g, "t")
    .replace(/gh/g, "g")
    .replace(/wh/g, "w")
    .replace(/wr/g, "r")
    .replace(/kn/g, "n")
    .replace(/[cq]/g, "k")
    .replace(/x/g, "ks")
    .replace(/z/g, "s")
    .replace(/v/g, "f")
    .replace(/j/g, "g")
    .replace(/l/g, "r")
    .replace(/p/g, "b")
    .replace(/t/g, "d")
    .replace(/y/g, "i")
    .replace(/ee|ea|ie/g, "i")
    .replace(/oo|ou/g, "u")
    .replace(/ai|ay|ei|ey/g, "a")
    .replace(/[ea]/g, "a")
    .replace(/[ou]/g, "o");

  // Collapse consecutive duplicate characters ("tommato" -> "domado", "aboboyaa" -> "aboboia")
  s = s.replace(/(.)\1+/g, "$1");

  // Drop weak trailing silent h if word is still long enough
  if (s.length > 4 && /[h]$/.test(s)) {
    s = s.slice(0, -1);
  }
  if (PHONETIC_CACHE.size < 4000) PHONETIC_CACHE.set(raw, s);
  return s;
}

function getCachedNgrams(str: string, n: 2 | 3): Set<string> {
  const cache = n === 2 ? BIGRAM_CACHE : TRIGRAM_CACHE;
  const cached = cache.get(str);
  if (cached) return cached;
  const padded = `_${str}_`;
  const grams = new Set<string>();
  if (padded.length < n) {
    grams.add(padded);
  } else {
    for (let i = 0; i <= padded.length - n; i += 1) {
      grams.add(padded.slice(i, i + n));
    }
  }
  if (cache.size < 4000) cache.set(str, grams);
  return grams;
}

/**
 * Dice coefficient over character bigrams + trigrams (0..1).
 */
export function ngramSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const biA = getCachedNgrams(a, 2);
  const biB = getCachedNgrams(b, 2);
  let biInter = 0;
  for (const g of biA) if (biB.has(g)) biInter += 1;
  const biDice = (2 * biInter) / (biA.size + biB.size);

  const triA = getCachedNgrams(a, 3);
  const triB = getCachedNgrams(b, 3);
  let triInter = 0;
  for (const g of triA) if (triB.has(g)) triInter += 1;
  const triDice = (2 * triInter) / (triA.size + triB.size);

  return biDice * 0.55 + triDice * 0.45;
}

/**
 * Normalized Damerau-Levenshtein similarity (0..1).
 */
export function editSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const maxLen = Math.max(a.length, b.length);
  const maxAllowed = Math.max(2, Math.ceil(maxLen * 0.55));
  const dist = editDistance(a, b, maxAllowed);
  if (dist > maxAllowed) return 0;
  return Math.max(0, 1 - dist / maxLen);
}

/**
 * Hybrid spelling + phonetic + n-gram similarity score (0..1).
 */
export function computeWordSimilarity(inputRaw: string, aliasRaw: string): number {
  const input = normalizeText(inputRaw, true).replace(/\s+/g, "");
  const alias = normalizeText(aliasRaw, true).replace(/\s+/g, "");
  if (!input || !alias) return 0;
  if (input === alias) return 1.0;

  // Reject wildly different lengths early for speed & accuracy
  const lenRatio = Math.min(input.length, alias.length) / Math.max(input.length, alias.length);
  if (lenRatio < 0.45) return 0;

  // Guard short words against false positives (e.g. "won" vs "ton", "hi" vs "go")
  if (alias.length <= 3 || input.length <= 3) {
    if (alias.length === 3 && input.length === 3) {
      const ed = editDistance(input, alias, 1);
      if (ed === 0) return 1;
      if (ed === 1 && phoneticKey(input) === phoneticKey(alias)) return 0.88;
    }
    return 0;
  }

  const edSim = editSimilarity(input, alias);
  const ngSim = ngramSimilarity(input, alias);
  const pIn = phoneticKey(input);
  const pAl = phoneticKey(alias);

  let phSim = 0;
  if (pIn && pAl) {
    if (pIn === pAl) {
      phSim = 0.96;
    } else {
      phSim = Math.max(editSimilarity(pIn, pAl), ngramSimilarity(pIn, pAl) * 0.92);
    }
  }

  // Substring bonus for clipped ASR words (e.g. "transpo" -> "transport")
  let clipBonus = 0;
  if (
    input.length >= 4 &&
    alias.length >= 5 &&
    (alias.startsWith(input) || input.startsWith(alias))
  ) {
    clipBonus = Math.min(0.12, lenRatio * 0.14);
  }

  const combined = edSim * 0.36 + phSim * 0.38 + ngSim * 0.26 + clipBonus;
  return Math.min(0.99, combined);
}

/**
 * Generate single words + merged 2-word and 3-word spans to catch ASR splits
 * such as "to mato", "ma ket", "trans port", "a bo boyaa".
 */
export function buildCandidateSpans(text: string): string[] {
  const folded = normalizeText(text, true);
  const tokens = folded.split(/\s+/).filter(Boolean);
  const spans = new Set<string>();

  for (let i = 0; i < tokens.length; i += 1) {
    spans.add(tokens[i]);
    if (i + 1 < tokens.length) {
      const merged2 = tokens[i] + tokens[i + 1];
      if (merged2.length <= 16) spans.add(merged2);
    }
    if (i + 2 < tokens.length) {
      const merged3 = tokens[i] + tokens[i + 1] + tokens[i + 2];
      if (merged3.length <= 18) spans.add(merged3);
    }
  }
  return Array.from(spans);
}

const GENERIC_SKIP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "have", "want", "would",
  "please", "could", "should", "about", "what", "when", "where", "which", "your",
  "will", "been", "they", "them", "were", "make", "give", "show", "take", "open",
  "find", "need", "help", "into", "over", "some", "many", "much", "very", "just",
  "like", "also", "then", "than", "here", "there", "come", "goes", "does", "done",
  "know", "tell", "said", "says", "me", "my", "you", "to", "in", "on", "at", "of",
  "is", "it", "be", "am", "are", "was", "no", "not", "yes", "ok", "okay", "hey",
  "plant", "plants", "planted", "planting", "water", "good", "bad", "best", "how",
  "why", "can", "all", "one", "two", "three", "four", "five", "six", "seven",
  "eight", "nine", "ten", "go", "back", "now", "more", "most", "time", "days",
  "week", "month", "year", "bags", "bag", "crates", "crate", "cedis", "cedi",
  "sell", "buy", "stop", "save", "keep", "list", "note", "notes", "log", "add",
  "check", "view", "read", "clear", "done", "left", "right", "high", "low",
  "wo", "na", "ne", "no", "mu", "so", "ma", "me", "ye", "se", "fa", "ka", "di",
  "kɔ", "ko", "bue", "san", "yoo", "aane", "daabi", "sɛn", "sen", "bɛn", "ben",
  "dɛn", "den", "sɛ", "bere", "adɛn", "aden", "nso", "yi", "bi", "biara", "paa",
]);

/**
 * Rank the top N closest matching items in a catalog against noisy ASR/typo text.
 */
export function rankClosestMatches<T>(
  text: string,
  catalog: CandidateItem<T>[],
  options: { minScore?: number; limit?: number; includeGeneric?: boolean } = {},
): ScoredMatch<T>[] {
  const minScore = options.minScore ?? 0.56;
  const limit = options.limit ?? 3;
  const rawSpans = buildCandidateSpans(text);
  const spans = options.includeGeneric
    ? rawSpans
    : rawSpans.filter((s) => !GENERIC_SKIP_WORDS.has(s));

  if (spans.length === 0) return [];

  const bestByItem = new Map<string, ScoredMatch<T>>();

  for (const item of catalog) {
    let bestScore = 0;
    let bestAlias = "";
    let bestSpan = "";

    for (const alias of item.aliases) {
      const normalizedAlias = normalizeText(alias, true).replace(/\s+/g, "");
      if (!normalizedAlias) continue;
      for (const span of spans) {
        // Fast length guard
        const s = computeWordSimilarity(span, normalizedAlias);
        if (s > bestScore) {
          bestScore = s;
          bestAlias = alias;
          bestSpan = span;
          if (bestScore >= 1.0) break;
        }
      }
      if (bestScore >= 1.0) break;
    }

    if (bestScore >= minScore) {
      const weighted = bestScore + (item.priority ?? 0) * 0.01;
      const existing = bestByItem.get(item.id);
      if (!existing || weighted > existing.score) {
        bestByItem.set(item.id, {
          item,
          score: Math.min(1.0, weighted),
          matchedAlias: bestAlias,
          matchedInput: bestSpan,
        });
      }
    }
  }

  return Array.from(bestByItem.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
