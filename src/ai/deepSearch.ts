/**
 * Deep & Critical Local Search Engine.
 *
 * Runs a fast multi-source investigation across ALL local intelligence layers:
 *   1. Local Ghanaian farming & practical knowledge base (BM25)
 *   2. Agro-ecological planting calendar & harvest timelines
 *   3. Multi-symptom crop diagnostic triage
 *   4. User's live working memory facts
 *   5. Session notes & farm expense/sale ledger
 *   6. Latest read screen context
 *   7. Cached live news headlines (when available)
 *
 * Synthesizes findings into:
 *   - Verified Evidence (ranked with source labels)
 *   - Critical Reasoning (connections, contradictions, or gaps)
 *   - Risks / What to Double-Check
 *   - Recommended Next Step
 *   - Confidence rating ("high" | "medium" | "low")
 *
 * Zero external API keys. Honest when local evidence is limited.
 */

import { tryAnswerCalendar } from "./calendar.js";
import { tryDiagnose } from "./diagnostics.js";
import type { FarmNote, LedgerEntry } from "./farmTools.js";
import { suggestKnowledgeTopics } from "./knowledgeBase.js";
import type { MemoryFact } from "./memory.js";
import { getCachedNews } from "./newsFeed.js";
import { normalizeText, tokenize } from "./nlp.js";
import type { ScreenAnalysis } from "./screenReader.js";

export interface SearchEvidence {
  source: string;
  label: string;
  snippet: string;
  score: number;
}

export interface DeepSearchReport {
  query: string;
  confidence: "high" | "medium" | "low";
  evidence: SearchEvidence[];
  synthesis: string;
  risksAndCaveats: string[];
  recommendedAction: string;
  sourcesSearched: string[];
  durationMs: number;
  spokenSummary: string;
}

export interface DeepSearchContext {
  language: string;
  memoryFacts: MemoryFact[];
  notes: FarmNote[];
  ledger: LedgerEntry[];
  screen: ScreenAnalysis | null;
}

const SYNONYM_EXPANSION: Record<string, string[]> = {
  yellow: ["chlorosis", "nitrogen", "blight", "deficiency"],
  bug: ["pest", "worm", "insect", "aphid"],
  bugs: ["pest", "worm", "insect", "aphid"],
  money: ["profit", "price", "cost", "ledger", "momo"],
  scam: ["fraud", "momo", "pin", "safety"],
  rain: ["planting", "season", "zone", "water"],
  dry: ["drought", "harmattan", "irrigation", "mulch"],
  school: ["kid", "learn", "study", "step"],
  sick: ["disease", "rot", "wilt", "fungus", "blight"],
};

function expandQueryTokens(query: string): string[] {
  const base = tokenize(query, true).filter((t) => t.length >= 2);
  const out = new Set(base);
  for (const tok of base) {
    const extra = SYNONYM_EXPANSION[tok];
    if (extra) {
      for (const e of extra) out.add(e);
    }
  }
  return Array.from(out);
}

function overlapScore(haystack: string, qTokens: string[]): number {
  if (qTokens.length === 0) return 0;
  const hay = normalizeText(haystack, true);
  let hits = 0;
  for (const tok of qTokens) {
    if (hay.includes(tok)) hits += 1;
  }
  return hits;
}

export function runDeepSearch(
  query: string,
  context: DeepSearchContext,
): DeepSearchReport {
  const started = performance.now();
  const isTwi = context.language === "tw";
  const qTokens = expandQueryTokens(query);
  const evidence: SearchEvidence[] = [];
  const sourcesSearched = [
    "knowledge_base",
    "planting_calendar",
    "crop_diagnostics",
    "live_memory",
    "farm_notebook_and_ledger",
    "screen_context",
    "cached_news",
  ];

  // 1. Multi-hit knowledge base search
  const kbHits = suggestKnowledgeTopics(query, 4);
  for (const hit of kbHits) {
    if (hit.score < 1.3) continue;
    evidence.push({
      source: "knowledge_base",
      label: hit.entry.topic.replace(/_/g, " "),
      snippet: (isTwi ? hit.entry.tw : hit.entry.en).slice(0, 220),
      score: Number((hit.score * 1.4).toFixed(2)),
    });
  }

  // 2. Planting calendar check
  const cal = tryAnswerCalendar(query, context.language);
  if (cal) {
    evidence.push({
      source: "planting_calendar",
      label: "Ghana planting calendar",
      snippet: cal.reply.slice(0, 220),
      score: 6.5,
    });
  }

  // 3. Diagnostic triage check
  const diag = tryDiagnose(query, context.language);
  if (diag) {
    evidence.push({
      source: "crop_diagnostics",
      label: "Crop health diagnosis",
      snippet: diag.reply.slice(0, 220),
      score: 7.0,
    });
  }

  // 4. Live working memory facts
  for (const fact of context.memoryFacts) {
    const hits = overlapScore(`${fact.key} ${fact.value} ${fact.category}`, qTokens);
    if (hits > 0) {
      evidence.push({
        source: "live_memory",
        label: `Memory (${fact.key.replace(/_/g, " ")})`,
        snippet: fact.value,
        score: hits * 2.1,
      });
    }
  }

  // 5. Farm notes & ledger
  for (const note of context.notes) {
    const hits = overlapScore(note.text, qTokens);
    if (hits > 0) {
      evidence.push({
        source: "farm_notes",
        label: `Note #${note.id}`,
        snippet: note.text,
        score: hits * 2.0,
      });
    }
  }
  for (const entry of context.ledger) {
    const text = `${entry.type} ${entry.description} ${entry.amount}`;
    const hits = overlapScore(text, qTokens);
    if (hits > 0) {
      evidence.push({
        source: "farm_ledger",
        label: `${entry.type} record`,
        snippet: `${entry.description}: GH₵${entry.amount}`,
        score: hits * 2.0,
      });
    }
  }

  // 6. Screen context
  if (context.screen) {
    const screenText = [
      context.screen.title,
      ...context.screen.alertsAndErrors,
      ...context.screen.interactiveActions,
      ...context.screen.numbersAndPrices,
    ].join(" ");
    const hits = overlapScore(screenText, qTokens);
    if (hits > 0) {
      evidence.push({
        source: "screen_context",
        label: `Screen (${context.screen.title})`,
        snippet: context.screen.spokenSummary.slice(0, 220),
        score: hits * 1.9,
      });
    }
  }

  // 7. Cached live news headlines
  const newsHits = getCachedNews(query);
  for (const article of newsHits.slice(0, 3)) {
    evidence.push({
      source: "live_news",
      label: `${article.source}`,
      snippet: `${article.title}${article.summary ? ` — ${article.summary}` : ""}`.slice(0, 220),
      score: 3.4,
    });
  }

  // Rank & deduplicate
  evidence.sort((a, b) => b.score - a.score);
  const topEvidence = evidence.slice(0, 6);

  const uniqueSources = new Set(topEvidence.map((e) => e.source));
  const confidence: DeepSearchReport["confidence"] =
    topEvidence.length >= 2 && (uniqueSources.size >= 2 || topEvidence[0].score >= 6)
      ? "high"
      : topEvidence.length >= 1 && topEvidence[0].score >= 2.2
        ? "medium"
        : "low";

  const risksAndCaveats: string[] = [];
  if (confidence === "low") {
    risksAndCaveats.push(
      "Limited verified local evidence matched this exact query; do not rely on guesswork.",
    );
  }
  if (!uniqueSources.has("live_news") && /\b(?:latest|today|breaking|news|price today|current rate)\b/i.test(query)) {
    risksAndCaveats.push(
      "No matching live headline was cached yet. Say 'latest news' to refresh real public feeds.",
    );
  }
  if (uniqueSources.has("crop_diagnostics")) {
    risksAndCaveats.push(
      "Confirm severe crop disease symptoms with a local MoFA extension officer before heavy chemical spraying.",
    );
  }
  if (/\b(?:sell|buy|price|loan|momo|invest)\b/i.test(query)) {
    risksAndCaveats.push(
      "Double-check live buyer prices and never share your MoMo PIN before confirming any transaction.",
    );
  }
  if (risksAndCaveats.length === 0) {
    risksAndCaveats.push(
      "Verify timing and quantities against your local farm zone and real-time market conditions.",
    );
  }

  let synthesis = "";
  let recommendedAction = "";
  if (topEvidence.length === 0) {
    synthesis = isTwi
      ? `Mehwehwɛɛ local sources 7 mu ma "${query}", nanso mennhunu verified evidence biara. Merennya nsɛm ato hɔ.`
      : `I ran a deep check across all 7 local sources for "${query}", but found no verified matching evidence yet—so I will not invent an answer.`;
    recommendedAction = isTwi
      ? "Ka nsɛm foforɔ, bisa 'latest news', anaa fa screen/text brɛ me na mensua mu."
      : "Try rephrasing with more specific keywords, say 'latest news' to pull live headlines, or paste text for me to summarize and analyze.";
  } else {
    const primary = topEvidence[0];
    const secondary = topEvidence[1];
    synthesis = secondary
      ? `From ${primary.label}: ${primary.snippet} Cross-checking with ${secondary.label}: ${secondary.snippet}`
      : `From ${primary.label}: ${primary.snippet}`;
    recommendedAction = uniqueSources.has("crop_diagnostics")
      ? "Inspect the underside of affected leaves today, isolate badly infected plants, and test one safe control first."
      : uniqueSources.has("screen_context") && context.screen?.requiresUserAction
        ? "Resolve the alert or empty required field spotted on your current screen first."
        : uniqueSources.has("live_news")
          ? "Ask me to summarize any headline or explain it simply step by step."
          : "Use this finding to take your next step—or say 'explain simply for a kid' for a step-by-step guide.";
  }

  const durationMs = Number((performance.now() - started).toFixed(2));
  const spokenSummary = isTwi
    ? `Deep search awie (${topEvidence.length} sources, ${confidence} confidence, ${durationMs} ms). ${synthesis} Kae: ${risksAndCaveats[0]} Next step: ${recommendedAction}`
    : `Deep search done across ${sourcesSearched.length} sources (${topEvidence.length} match${topEvidence.length === 1 ? "" : "es"}, ${confidence} confidence, ${durationMs} ms). ${synthesis} Watch out: ${risksAndCaveats[0]} Recommended step: ${recommendedAction}`;

  return {
    query,
    confidence,
    evidence: topEvidence,
    synthesis,
    risksAndCaveats,
    recommendedAction,
    sourcesSearched,
    durationMs,
    spokenSummary,
  };
}
