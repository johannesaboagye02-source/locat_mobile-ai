/**
 * Local Screen Reader & Context Analyzer.
 *
 * Accepts structured screen snapshots (screen name, title, raw visible text,
 * buttons/inputs/alerts) from the web/mobile client, stores them in session
 * memory, highlights required actions, errors, prices, and interactive options,
 * and produces a clear spoken summary (or kid-friendly walkthrough).
 */

import { normalizeText } from "./nlp.js";

export interface ScreenElement {
  label: string;
  type?: string;
  value?: string;
  actionHint?: string;
  required?: boolean;
  error?: string;
}

export interface ScreenSnapshotInput {
  screenName?: string;
  title?: string;
  rawText?: string;
  elements?: ScreenElement[];
  timestamp?: string;
}

export interface ScreenAnalysis {
  screenName: string;
  title: string;
  purpose: string;
  interactiveActions: string[];
  alertsAndErrors: string[];
  missingRequired: string[];
  numbersAndPrices: string[];
  spokenSummary: string;
  kidSummary: string;
  requiresUserAction: boolean;
  updatedAt: string;
}

const SCREEN_PURPOSES: Record<string, string> = {
  home: "your main dashboard with quick shortcuts",
  market: "the market screen where you check crop prices and buyers",
  sell: "the sell produce screen where you enter crop, quantity, and price",
  transport: "the transport screen for finding a truck, lorry, or okada rider",
  map: "the map screen showing nearby farms, markets, and vehicles",
  profile: "your farmer profile and account details",
  settings: "the settings screen for language and app preferences",
};

const ACTION_VERB_RE =
  /\b(?:sell|buy|pay|send|confirm|submit|save|continue|next|open|start|record|call|reply|accept|reject|approve|cancel|retry|verify|login|sign in|publish|upload|download|share)\b/i;
const ALERT_RE =
  /\b(?:error|failed|invalid|required|missing|warning|expired|declined|overdue|urgent|must|please enter|cannot|try again|unpaid|pending)\b/i;
const PRICE_NUM_RE =
  /(?:gh₵|gh¢|ghc|₵|¢)\s*\d+(?:,\d{3})*(?:\.\d+)?|\b\d+(?:,\d{3})*(?:\.\d+)?\s*(?:cedis?|bags?|crates?|kg|acres?|%|hours?|mins?|days?)\b/gi;

export function analyzeScreen(
  input: ScreenSnapshotInput,
  language = "en-GH",
): ScreenAnalysis {
  const screenName = (input.screenName || "screen").trim().slice(0, 64);
  const title = (input.title || screenName).trim().slice(0, 120);
  const rawText = (input.rawText || "").trim().slice(0, 8000);
  const elements = Array.isArray(input.elements) ? input.elements.slice(0, 60) : [];

  const interactiveActions: string[] = [];
  const alertsAndErrors: string[] = [];
  const missingRequired: string[] = [];

  for (const el of elements) {
    if (!el || typeof el !== "object") continue;
    const label = String(el.label ?? "").trim().slice(0, 100);
    if (!label) continue;
    const type = String(el.type ?? "").toLowerCase();
    const val = String(el.value ?? "").trim();
    const err = String(el.error ?? "").trim();

    if (err) {
      alertsAndErrors.push(`${label}: ${err}`);
    } else if (ALERT_RE.test(label) || ALERT_RE.test(val)) {
      alertsAndErrors.push(val ? `${label} (${val})` : label);
    }

    if (el.required && !val) {
      missingRequired.push(label);
    }

    if (
      type === "button" ||
      type === "action" ||
      type === "link" ||
      el.actionHint ||
      ACTION_VERB_RE.test(label)
    ) {
      if (!interactiveActions.includes(label)) {
        interactiveActions.push(label);
      }
    }
  }

  // Also scan raw visible text lines for errors, actions, and numbers
  const lines = rawText
    .split(/\r?\n|(?<=[.!?])\s+/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 2);

  for (const line of lines) {
    if (ALERT_RE.test(line) && alertsAndErrors.length < 6) {
      if (!alertsAndErrors.some((a) => a.toLowerCase() === line.toLowerCase())) {
        alertsAndErrors.push(line.slice(0, 140));
      }
    }
    if (
      line.length <= 42 &&
      ACTION_VERB_RE.test(line) &&
      interactiveActions.length < 8 &&
      !interactiveActions.some((a) => a.toLowerCase() === line.toLowerCase())
    ) {
      interactiveActions.push(line);
    }
  }

  const combinedText = `${title}\n${rawText}\n${elements.map((e) => `${e.label} ${e.value ?? ""}`).join(" ")}`;
  const numbersAndPrices = Array.from(
    new Set(Array.from(combinedText.matchAll(PRICE_NUM_RE)).map((m) => m[0].trim())),
  ).slice(0, 8);

  const purpose =
    SCREEN_PURPOSES[screenName.toLowerCase()] ||
    `the "${title}" screen`;
  const requiresUserAction = alertsAndErrors.length > 0 || missingRequired.length > 0;
  const isTwi = language === "tw";

  const parts: string[] = [];
  parts.push(
    isTwi
      ? `Wowɔ ${title} screen so (${purpose}).`
      : `You are on ${purpose}.`,
  );

  if (alertsAndErrors.length > 0) {
    parts.push(
      isTwi
        ? `Alert! Megu so rehu haw: ${alertsAndErrors.slice(0, 2).join("; ")}.`
        : `Heads up, I spotted an alert or error: ${alertsAndErrors.slice(0, 2).join("; ")}.`,
    );
  }
  if (missingRequired.length > 0) {
    parts.push(
      isTwi
        ? `Fields a ehia sɛ wohyɛ: ${missingRequired.slice(0, 3).join(", ")}.`
        : `Required fields still empty: ${missingRequired.slice(0, 3).join(", ")}.`,
    );
  }
  if (numbersAndPrices.length > 0) {
    parts.push(
      isTwi
        ? `Prices ne numbers a ɛwɔ so: ${numbersAndPrices.slice(0, 4).join(", ")}.`
        : `Key numbers on screen: ${numbersAndPrices.slice(0, 4).join(", ")}.`,
    );
  }
  if (interactiveActions.length > 0) {
    parts.push(
      isTwi
        ? `Buttons a wobɛtumi amia: ${interactiveActions.slice(0, 4).join(", ")}.`
        : `Actions you can tap: ${interactiveActions.slice(0, 4).join(", ")}.`,
    );
  } else if (lines.length > 0 && alertsAndErrors.length === 0) {
    parts.push(
      isTwi
        ? `Deɛ ɛwɔ so: ${lines.slice(0, 2).join(". ")}.`
        : `Main text: ${lines.slice(0, 2).join(". ")}.`,
    );
  }

  const kidSteps: string[] = [
    `Step 1: Look at the screen name — "${title}".`,
    missingRequired.length > 0
      ? `Step 2: Fill in the empty box for ${missingRequired[0]}.`
      : alertsAndErrors.length > 0
        ? `Step 2: Read the warning "${alertsAndErrors[0]}" and fix it first.`
        : `Step 2: Read the numbers or message carefully: ${numbersAndPrices[0] || lines[0] || "nothing urgent"}.`,
    interactiveActions.length > 0
      ? `Step 3: Tap "${interactiveActions[0]}" when you are ready.`
      : `Step 3: Ask me anytime if you want help with this page!`,
  ];

  return {
    screenName,
    title,
    purpose,
    interactiveActions: interactiveActions.slice(0, 8),
    alertsAndErrors: alertsAndErrors.slice(0, 6),
    missingRequired: missingRequired.slice(0, 6),
    numbersAndPrices,
    spokenSummary: parts.join(" "),
    kidSummary: `Let's read "${title}" together! ${kidSteps.join(" ")}`,
    requiresUserAction,
    updatedAt: input.timestamp || new Date().toISOString(),
  };
}

export class LocalScreenContextStore {
  private readonly snapshots = new Map<string, { raw: ScreenSnapshotInput; analysis: ScreenAnalysis }>();

  clearSession(sessionId: string): void {
    this.snapshots.delete(sessionId);
  }

  setScreen(
    sessionId: string,
    input: ScreenSnapshotInput,
    language = "en-GH",
  ): ScreenAnalysis {
    const analysis = analyzeScreen(input, language);
    this.snapshots.set(sessionId, { raw: input, analysis });
    return analysis;
  }

  getLatest(sessionId: string): { raw: ScreenSnapshotInput; analysis: ScreenAnalysis } | null {
    return this.snapshots.get(sessionId) ?? null;
  }

  /**
   * Handle screen-reading voice/text queries ("read my screen", "what is on screen?",
   * "what should I tap?", "is there an error on screen?", "read screen for a kid").
   */
  tryHandleQuery(
    sessionId: string,
    text: string,
    language: string,
  ): { intent: string; reply: string; slots: Record<string, unknown> } | null {
    const folded = normalizeText(text, true);
    const isTwi = language === "tw";

    const asksAboutScreen =
      /\b(?:read (?:my |the |this )?screen|what(?:'s| is) on (?:my |the |this )?screen|scan (?:my |the |this )?screen|describe (?:my |the |this )?screen|summarize (?:my |the |this )?screen|what should i (?:tap|click|press)|errors? on (?:my |the |this )?screen|alerts? on (?:my |the |this )?screen|kenkan me screen)\b/i.test(
        folded,
      );
    if (!asksAboutScreen) return null;

    const latest = this.snapshots.get(sessionId);
    if (!latest) {
      return {
        intent: "screen_read",
        reply: isTwi
          ? "Mennya nnyaa screen snapshot biara. Fa screen text anaa elements brɛ me via /api/v1/screen/read na mɛkenkan akyerɛ wo."
          : "I do not have a screen snapshot yet. Send your screen text or elements to the screen reader and I will read it aloud and flag any actions needed.",
        slots: { has_screen: false },
      };
    }

    const analysis = analyzeScreen(latest.raw, language);
    const kidMode = /\b(?:kid|child|simple|easy|step by step|mmofra)\b/i.test(folded);
    const asksTap = /\b(?:tap|click|press|button)\b/i.test(folded);
    const asksError = /\b(?:error|warning|alert|wrong|missing)\b/i.test(folded);

    let reply = analysis.spokenSummary;
    if (kidMode) {
      reply = analysis.kidSummary;
    } else if (asksTap) {
      reply =
        analysis.interactiveActions.length > 0
          ? isTwi
            ? `Buttons a wobɛtumi amia wɔ ${analysis.title} so: ${analysis.interactiveActions.join(", ")}.`
            : `On ${analysis.title}, you can tap: ${analysis.interactiveActions.join(", ")}.`
          : isTwi
            ? `Menhunu button biara a ɛhia sɛ womia wɔ ${analysis.title} so.`
            : `I did not find any action buttons on ${analysis.title}.`;
    } else if (asksError) {
      reply =
        analysis.alertsAndErrors.length > 0 || analysis.missingRequired.length > 0
          ? isTwi
            ? `Aane, haw anaa alert wɔ screen no so: ${[...analysis.alertsAndErrors, ...analysis.missingRequired.map((f) => `missing ${f}`)].join("; ")}.`
            : `Yes, I found on ${analysis.title}: ${[...analysis.alertsAndErrors, ...analysis.missingRequired.map((f) => `empty required field ${f}`)].join("; ")}.`
          : isTwi
            ? `Daabi, menhunu error anaa missing field biara wɔ ${analysis.title} so.`
            : `No errors or missing required fields were detected on ${analysis.title}.`;
    }

    return {
      intent: "screen_read",
      reply,
      slots: {
        has_screen: true,
        screen: analysis,
      },
    };
  }
}
