/**
 * Fast, deterministic, zero-API extractive summarizer.
 *
 * Supports three modes:
 *  - "brief": crisp 1-3 sentence spoken summary (ideal for TTS)
 *  - "bullets": key points, numbers, and action items
 *  - "kid": short, simple, step-by-step plain-language summary
 */

import { normalizeText } from "./nlp.js";

export type SummaryMode = "brief" | "bullets" | "kid";

export interface SummaryResult {
  mode: SummaryMode;
  summary: string;
  keyPoints: string[];
  actionItems: string[];
  keyNumbers: string[];
  originalWords: number;
  summaryWords: number;
  compressionRatio: number;
}

const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were",
  "been", "have", "has", "had", "not", "but", "you", "your", "they", "their",
  "them", "will", "would", "could", "should", "can", "into", "about", "after",
  "before", "over", "under", "between", "while", "where", "when", "which",
  "what", "who", "how", "why", "also", "very", "more", "some", "such", "than",
  "then", "there", "here", "just", "only", "most", "each", "many", "much",
  "its", "our", "out", "all", "any", "she", "him", "his", "her", "one", "two",
]);

const ACTION_CUE_RE =
  /\b(?:must|should|need to|required|please|important|remember|deadline|always|submit|pay|call|reply|confirm|verify|avoid|do not|don't|make sure|contact)\b/i;

const NUMBER_RE =
  /(?:gh₵|gh¢|ghc|₵|¢|\$|€|£)?\d+(?:,\d{3})*(?:\.\d+)?(?:\s*(?:%|cedis?|percent|bags?|crates?|kg|acres?|hectares?|days?|weeks?|months?|years?|people|farmers?))?/gi;

const SIMPLE_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\butilize\b/gi, "use"],
  [/\bapproximately\b/gi, "about"],
  [/\bdemonstrate\b/gi, "show"],
  [/\binvestigate\b/gi, "check"],
  [/\bconsequently\b/gi, "so"],
  [/\btherefore\b/gi, "so"],
  [/\bhowever\b/gi, "but"],
  [/\badditionally\b/gi, "also"],
  [/\bfurthermore\b/gi, "also"],
  [/\bimmediately\b/gi, "right away"],
  [/\bsufficient\b/gi, "enough"],
  [/\brequire(?:s|d)?\b/gi, "need"],
  [/\bprevent(?:s|ed|ing)?\b/gi, "stop"],
  [/\bindicate(?:s|d)?\b/gi, "show"],
  [/\bobtain\b/gi, "get"],
  [/\bpurchase\b/gi, "buy"],
  [/\bcommence\b/gi, "start"],
  [/\bassistance\b/gi, "help"],
];

function splitSentences(text: string): string[] {
  return text
    .replace(/\r?\n+/g, ". ")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length >= 12);
}

function contentWords(text: string): string[] {
  return normalizeText(text, true)
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const w of a) {
    if (b.has(w)) inter += 1;
  }
  return inter / (a.size + b.size - inter);
}

function simplifyForKid(sentence: string): string {
  let out = sentence.replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
  for (const [pattern, replacement] of SIMPLE_REPLACEMENTS) {
    out = out.replace(pattern, replacement);
  }
  // Keep sentences short for easy reading & speaking
  if (out.length > 135) {
    const cut = out.indexOf(",", 55);
    if (cut > 0 && cut < 125) {
      out = `${out.slice(0, cut)}.`;
    }
  }
  return out;
}

export function summarizeText(
  rawText: string,
  mode: SummaryMode = "brief",
  maxPoints = 3,
): SummaryResult {
  const cleaned = (rawText || "").trim();
  const originalWords = cleaned ? cleaned.split(/\s+/).length : 0;
  if (!cleaned) {
    return {
      mode,
      summary: "Please provide text to summarize.",
      keyPoints: [],
      actionItems: [],
      keyNumbers: [],
      originalWords: 0,
      summaryWords: 0,
      compressionRatio: 1,
    };
  }

  const sentences = splitSentences(cleaned);
  const keyNumbers = Array.from(
    new Set(
      Array.from(cleaned.matchAll(NUMBER_RE))
        .map((m) => m[0].trim())
        .filter((s) => s.length >= 2 || /\d/.test(s)),
    ),
  ).slice(0, 8);

  if (sentences.length <= 1) {
    const single = mode === "kid" ? simplifyForKid(cleaned) : cleaned;
    const summaryWords = single.split(/\s+/).length;
    return {
      mode,
      summary: mode === "kid" ? `Here is the simple idea: ${single}` : single,
      keyPoints: [single],
      actionItems: ACTION_CUE_RE.test(cleaned) ? [single] : [],
      keyNumbers,
      originalWords,
      summaryWords,
      compressionRatio: originalWords > 0 ? Number((summaryWords / originalWords).toFixed(2)) : 1,
    };
  }

  // Word frequency weights across the passage
  const freq = new Map<string, number>();
  for (const s of sentences) {
    for (const w of contentWords(s)) {
      freq.set(w, (freq.get(w) ?? 0) + 1);
    }
  }

  // Score every sentence using content salience, lead position, numeric facts, and action cues
  const scored = sentences.map((sentence, idx) => {
    const words = contentWords(sentence);
    const wordSet = new Set(words);
    const tfScore =
      words.length > 0
        ? words.reduce((acc, w) => acc + Math.log1p(freq.get(w) ?? 0), 0) /
          Math.sqrt(words.length)
        : 0;
    const leadBoost = idx === 0 ? 1.15 : idx === 1 ? 0.55 : idx === sentences.length - 1 ? 0.35 : 0;
    const numBoost = /\d/.test(sentence) ? 0.45 : 0;
    const actionBoost = ACTION_CUE_RE.test(sentence) ? 0.65 : 0;
    const lenPenalty = words.length < 4 ? -0.8 : words.length > 40 ? -0.35 : 0;
    return {
      sentence,
      idx,
      wordSet,
      score: tfScore + leadBoost + numBoost + actionBoost + lenPenalty,
    };
  });

  // Select diverse top sentences (suppress near-duplicates)
  const targetCount = Math.min(Math.max(1, maxPoints), sentences.length);
  const picked: typeof scored = [];
  for (const cand of [...scored].sort((a, b) => b.score - a.score)) {
    if (picked.length >= targetCount) break;
    const redundant = picked.some((p) => jaccard(p.wordSet, cand.wordSet) > 0.55);
    if (!redundant) picked.push(cand);
  }
  picked.sort((a, b) => a.idx - b.idx);

  const rawPoints = picked.map((p) => p.sentence);
  const actionItems = sentences
    .filter((s) => ACTION_CUE_RE.test(s))
    .slice(0, 3)
    .map((s) => (mode === "kid" ? simplifyForKid(s) : s));

  const keyPoints = mode === "kid" ? rawPoints.map(simplifyForKid) : rawPoints;
  let summary = "";

  if (mode === "brief") {
    summary = keyPoints.join(" ");
  } else if (mode === "bullets") {
    const bulletText = keyPoints.map((p, i) => `${i + 1}) ${p}`).join(" ");
    const actText = actionItems.length > 0 ? ` Next steps: ${actionItems[0]}` : "";
    summary = `Key points: ${bulletText}${actText}`;
  } else {
    const steps = keyPoints.map((p, i) => `Step ${i + 1}: ${p}`).join(" ");
    summary = `Here is the easy version. ${steps}`;
  }

  const summaryWords = summary.split(/\s+/).length;
  return {
    mode,
    summary,
    keyPoints,
    actionItems,
    keyNumbers,
    originalWords,
    summaryWords,
    compressionRatio: originalWords > 0 ? Number((summaryWords / originalWords).toFixed(2)) : 1,
  };
}
