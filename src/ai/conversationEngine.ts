import type { MarketplaceAdapter } from "../integrations/gharvest/marketplace.js";
import { tryAnswerCalendar } from "./calendar.js";
import { tryCalculate } from "./calculator.js";
import {
  blendEnGhReply,
  blendTwiReply,
  formatOptionsForTTS,
  getSearchingAlert,
  prepareForTTS,
} from "./codeSwitch.js";
import { tryDiagnose } from "./diagnostics.js";
import { LocalFarmNotebook } from "./farmTools.js";
import {
  getKnowledgeById,
  searchKnowledge,
  suggestKnowledgeTopics,
} from "./knowledgeBase.js";
import {
  CROP_MAP,
  classifySpeechAct,
  extractCrop,
  extractPrimaryNumber,
  extractSellSlots,
  fuzzyMatchToken,
  hasNegationBefore,
  hasUnicodeWordMatch,
  normalizeText,
  suggestCommands,
  suggestCrops,
  tokenize,
} from "./nlp.js";
import { createToolRegistry } from "./tools/defaults.js";
import type { ToolRegistry } from "./tools/registry.js";
import type { ToolCall, ToolResult } from "./tools/schemas.js";

export interface AIActionResponse {
  spokenReply: string;
  language: string;
  intent: string;
  navTarget: string | null;
  slots: Record<string, unknown>;
  expectsFollowup: boolean;
}

export interface ConversationTurn {
  role: string;
  text: string;
}

export type LLMFn = (
  userText: string,
  language: string,
  history: ConversationTurn[],
) => string;

interface PendingFlow {
  step: "ask_crop" | "ask_quantity" | "ask_price" | "confirm_listing";
  language: string;
  crop?: string;
  quantity?: number;
  price?: number;
  unit?: string;
}

interface SessionMemory {
  lastIntent?: string;
  lastNavTarget?: string;
  navStack: string[];
  lastCrop?: string;
  lastAssistantReply?: string;
}

interface ClarificationOption {
  index: number;
  label: string;
  kind: "command" | "sell_crop" | "market_crop" | "knowledge";
  intent?: string;
  navTarget?: string | null;
  crop?: string;
  knowledgeId?: string;
}

interface PendingClarification {
  options: ClarificationOption[];
  language: string;
  forSellFlowCrop?: boolean;
}

export interface KofiConversationEngineOptions {
  maxHistory?: number;
  llmFn?: LLMFn;
  toolRegistry?: ToolRegistry;
  marketplaceAdapter?: MarketplaceAdapter;
}

const COMMAND_FUZZY_KEYWORDS: Record<string, readonly string[]> = {
  market: ["market", "price", "prices"],
  transport: ["transport", "truck", "rider", "lorry", "okada", "aboboyaa"],
  settings: ["settings", "options", "preferences"],
  profile: ["profile", "account"],
  map: ["location", "where"],
  home: ["dashboard"],
};

function formatCurrency(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

/**
 * High-speed, zero-API local conversation & navigation engine for Kofi.
 * Combines:
 *  - Execute vs. Answer vs. Clarify speech-act router
 *  - Negation & typo-tolerant fuzzy NLU (English + Asante Twi)
 *  - One-shot multi-slot extraction & mid-flow slot editing
 *  - Safe local farm economics / arithmetic / unit calculator
 *  - BM25-ranked local Ghanaian agriculture & app knowledge engine
 *  - Multi-turn session memory (navigation stack, crop anaphora, draft recall)
 *  - Optional in-process `llmFn` hook for external local models
 */
export class KofiConversationEngine {
  static readonly COMMAND_ALIASES: Record<string, readonly string[]> = {
    cancel: ["cancel", "stop", "gyae", "forget it", "leave it", "abort", "never mind"],
    sell: ["sell", "tɔn", "metɔn", "list produce", "put on market", "sell crop", "post listing"],
    market: ["market", "price", "prices", "gua", "boɔ", "how much", "check cost", "buyers"],
    transport: [
      "transport",
      "truck",
      "rider",
      "lorry",
      "lɔre",
      "okada",
      "aboboyaa",
      "find ride",
      "delivery",
    ],
    map: ["map", "location", "where am i", "show me", "asase mfonyin"],
    profile: ["profile", "account", "my details", "my name"],
    settings: ["settings", "options", "nhyehyɛe", "preferences"],
    home: ["home", "fie", "dashboard", "go back", "main screen"],
    greeting: [
      "akwaaba",
      "hello",
      "hi",
      "hey",
      "good morning",
      "good afternoon",
      "good evening",
      "meda wo akye",
    ],
  };

  static readonly TWI_NUMBER_WORDS: Record<string, number> = {
    zero: 0,
    hwee: 0,
    one: 1,
    baako: 1,
    two: 2,
    mmienu: 2,
    three: 3,
    mmiɛnsa: 3,
    four: 4,
    nnan: 4,
    five: 5,
    nnum: 5,
    six: 6,
    nsia: 6,
    seven: 7,
    nson: 7,
    eight: 8,
    nwɔtwe: 8,
    nine: 9,
    nkron: 9,
    ten: 10,
    edu: 10,
  };

  static readonly TWI_MARKERS: readonly string[] = [
    "ɛ",
    "ɔ",
    "akwaaba",
    "me pɛ",
    "mepe",
    "boɔ",
    "gua",
    "lɔre",
    "fie",
    "nnɔbae",
    "medaase",
    "meda wo ase",
    "anaa",
    "hwan",
    "sɛn",
    "mmoawa",
    "ɔyare",
    "bankye",
    "aburo",
    "ntoosi",
    "bayerɛ",
    "mako",
    "adɛn",
    "aden",
    "hefa",
    "mɛyɛ",
    "gyae",
    "nkotokuo",
    "aane",
    "daabi",
    "yoo",
    "sɛsa",
  ];

  static readonly CROP_MAP: Record<string, string> = CROP_MAP;

  private static readonly CODE_SWITCH_PREFIXES: Record<string, string> = {
    open_qa: "Mereboa wo",
    cancel: "Yoo",
    sell: "Mereboa wo",
    sell_produce: "Mereboa wo",
    sell_produce_flow: "Yoo",
    sell_produce_confirmation: "Yoo",
    sell_produce_complete: "Awie",
    sell_produce_unavailable: "Mereboa wo",
    check_market: "Hwehwɛ gua",
    find_transport: "Merehwehwɛ",
    open_map: "Hwɛ map no",
    open_profile: "Wo profile",
    open_settings: "Nhyehyɛe",
    go_home: "San kɔ fie",
    greeting: "Akwaaba",
    empty: "Mesrɛ wo",
    fallback: "Mete wo",
  };

  readonly maxHistory: number;
  readonly llmFn?: LLMFn;
  readonly toolRegistry: ToolRegistry;
  private readonly sessions = new Map<string, ConversationTurn[]>();
  private readonly pendingFlow = new Map<string, PendingFlow>();
  private readonly memory = new Map<string, SessionMemory>();
  private readonly pendingClarification = new Map<string, PendingClarification>();
  private readonly notebook = new LocalFarmNotebook();

  constructor(options: KofiConversationEngineOptions = {}) {
    const maxHistory = options.maxHistory ?? 12;
    if (maxHistory < 1) {
      throw new Error("maxHistory must be at least 1");
    }
    if (options.toolRegistry && options.marketplaceAdapter) {
      throw new Error("Pass either toolRegistry or marketplaceAdapter, not both.");
    }
    this.maxHistory = maxHistory;
    this.llmFn = options.llmFn;
    this.toolRegistry =
      options.toolRegistry ?? createToolRegistry(options.marketplaceAdapter);
  }

  private getMemory(sessionId: string): SessionMemory {
    let mem = this.memory.get(sessionId);
    if (!mem) {
      mem = { navStack: [] };
      this.memory.set(sessionId, mem);
    }
    return mem;
  }

  detectLanguage(text: string, hint = "tw"): string {
    const lower = (text || "").toLowerCase();
    if (KofiConversationEngine.TWI_MARKERS.some((marker) => lower.includes(marker))) {
      return "tw";
    }
    return hint.toLowerCase().startsWith("tw") ? "tw" : "en-GH";
  }

  classifyIntent(text: string): [string, number, Record<string, unknown>] {
    const lower = (text || "").toLowerCase();
    const folded = normalizeText(text, true);
    const tokens = tokenize(text, true);
    const scores = new Map<string, number>();

    for (const [intent, aliases] of Object.entries(
      KofiConversationEngine.COMMAND_ALIASES,
    )) {
      let score = 0;
      for (const alias of aliases) {
        if (
          hasUnicodeWordMatch(lower, alias) ||
          hasUnicodeWordMatch(folded, normalizeText(alias, true))
        ) {
          score += 1;
        }
      }
      if (score === 0) {
        const fuzzyTargets = COMMAND_FUZZY_KEYWORDS[intent];
        if (fuzzyTargets) {
          for (const tok of tokens) {
            if (tok.length < 4) continue;
            if (fuzzyTargets.some((kw) => fuzzyMatchToken(tok, kw))) {
              score += 0.85;
              break;
            }
          }
        }
      }
      if (score > 0) {
        scores.set(intent, score);
      }
    }

    if (scores.size === 0) {
      return ["fallback", 0.0, {}];
    }

    let bestIntent = "";
    let bestScore = -1;
    for (const [intent, score] of scores.entries()) {
      if (score > bestScore) {
        bestIntent = intent;
        bestScore = score;
      }
    }

    const confidence = Math.min(1.0, bestScore / 2.0);
    const slots: Record<string, unknown> = {};
    const crop = extractCrop(text);
    if (crop) slots.crop = crop;
    const number = extractPrimaryNumber(text);
    if (number !== null) slots.number = number;
    return [bestIntent, confidence, slots];
  }

  private codeSwitch(text: string, intent: string): string {
    if (!text) return text;
    return blendEnGhReply(text, intent);
  }

  /**
   * Return a short blended Twi-English waiting alert suitable for immediate TTS
   * playback when a slower ASR/LLM/search turn is still in progress.
   */
  getSearchingAlert(language = "tw"): string {
    return prepareForTTS(getSearchingAlert(language));
  }

  private recordTurn(sessionId: string, role: string, text: string): void {
    let history = this.sessions.get(sessionId);
    if (!history) {
      history = [];
      this.sessions.set(sessionId, history);
    }
    history.push({ role, text });
    if (history.length > this.maxHistory) {
      history.splice(0, history.length - this.maxHistory);
    }
  }

  private reply(
    sessionId: string,
    text: string,
    language: string,
    intent: string,
    navTarget: string | null = null,
    slots: Record<string, unknown> = {},
    expectsFollowup = false,
  ): AIActionResponse {
    const finalText =
      language === "en-GH"
        ? this.codeSwitch(text, intent)
        : blendTwiReply(text);
    this.recordTurn(sessionId, "assistant", finalText);

    const mem = this.getMemory(sessionId);
    mem.lastIntent = intent;
    mem.lastAssistantReply = finalText;
    if (typeof slots.crop === "string") {
      mem.lastCrop = slots.crop;
    }
    if (navTarget && navTarget !== mem.lastNavTarget) {
      if (mem.lastNavTarget) {
        mem.navStack.push(mem.lastNavTarget);
        if (mem.navStack.length > 10) mem.navStack.shift();
      }
      mem.lastNavTarget = navTarget;
    }

    return {
      spokenReply: finalText,
      language,
      intent,
      navTarget,
      slots,
      expectsFollowup,
    };
  }

  getHistory(sessionId = "default"): ConversationTurn[] {
    return (this.sessions.get(sessionId) ?? []).map((turn) => ({ ...turn }));
  }

  resetSession(sessionId = "default"): void {
    this.sessions.delete(sessionId);
    this.pendingFlow.delete(sessionId);
    this.memory.delete(sessionId);
    this.pendingClarification.delete(sessionId);
    this.notebook.clearSession(sessionId);
  }

  executeToolCall(call: ToolCall): ToolResult {
    return this.toolRegistry.execute(call);
  }

  private confirmationChoice(text: string): boolean | null {
    const normalized = text.toLowerCase().replace(/[.!?,']/g, "").trim();
    const firstWord = normalized ? normalized.split(/\s+/, 2)[0] : "";
    if (
      [
        "go ahead",
        "do it",
        "publish it",
        "confirm",
        "yes please",
        "looks good",
        "correct",
        "that is right",
      ].includes(normalized) ||
      ["yes", "yeah", "yep", "okay", "ok", "sure", "confirm", "aane", "yɛ", "yoo"].includes(
        firstWord,
      )
    ) {
      return true;
    }
    if (
      ["not now", "no thanks", "don't publish", "do not publish"].includes(normalized) ||
      ["no", "nope", "daabi"].includes(firstWord)
    ) {
      return false;
    }
    return null;
  }

  private askOpenLLM(
    userText: string,
    language: string,
    sessionId: string,
  ): string | null {
    if (!this.llmFn) return null;
    const answer = this.llmFn(userText, language, this.getHistory(sessionId)).trim();
    return answer || null;
  }

  private answerLocally(
    cleaned: string,
    language: string,
    sessionId: string,
  ): { reply: string; slots: Record<string, unknown> } | null {
    // 1. Optional injected local model adapter
    const llmReply = this.askOpenLLM(cleaned, language, sessionId);
    if (llmReply) {
      return { reply: llmReply, slots: {} };
    }

    // 2. Fast exact calculator / break-even / transport-per-unit / seed-rate / basket / conversions
    const calc = tryCalculate(cleaned, language);
    if (calc) {
      const slots: Record<string, unknown> = {
        result: calc.value,
        expression: calc.expression,
      };
      if (calc.unit) slots.unit = calc.unit;
      return { reply: calc.reply, slots };
    }

    // 3. Ghana agro-ecological planting calendar & harvest timelines
    const cal = tryAnswerCalendar(cleaned, language);
    if (cal) {
      return { reply: cal.reply, slots: cal.slots };
    }

    // 4. Multi-symptom crop health diagnostic triage
    const diag = tryDiagnose(cleaned, language);
    if (diag) {
      return { reply: diag.reply, slots: diag.slots };
    }

    // 5. Fast BM25 local Ghanaian agriculture, livestock, climate & app knowledge engine
    const kb = searchKnowledge(cleaned, 2.0);
    if (kb) {
      const isTwi = language === "tw";
      const slots: Record<string, unknown> = { topic: kb.entry.topic };
      if (kb.entry.crop) slots.crop = kb.entry.crop;
      return { reply: isTwi ? kb.entry.tw : kb.entry.en, slots };
    }

    return null;
  }

  /**
   * Build the next prompt in the guided selling flow using whatever slots
   * are currently filled (enabling one-shot multi-slot entry AND mid-flow editing).
   */
  private advanceSellFlow(
    sessionId: string,
    flow: PendingFlow,
    language: string,
    isInitial = false,
  ): AIActionResponse {
    const isTwi = language === "tw";
    flow.language = language;

    if (!flow.crop) {
      flow.step = "ask_crop";
      const replyText = isTwi
        ? "Merebue baabi a wode bɛtɔn wo nnɔbae. Nnɔbae bɛn na wopɛ sɛ wotɔn?"
        : "Opening the sell screen. What crop do you want to sell?";
      return this.reply(
        sessionId,
        replyText,
        language,
        isInitial ? "sell_produce" : "sell_produce_flow",
        "sell",
        {},
        true,
      );
    }

    if (flow.quantity === undefined || flow.quantity <= 0) {
      flow.step = "ask_quantity";
      const replyText = isInitial
        ? isTwi
          ? `Merebue baabi a wobɛtɔn wo ${flow.crop}. Nkotokuo sɛn na wowɔ?`
          : `Opening the sell screen for ${flow.crop}. How many bags or crates do you have?`
        : isTwi
          ? `Yoo, ${flow.crop}. Nkotokuo anaa adaka sɛn na wopɛ sɛ wotɔn?`
          : `Got it, ${flow.crop}. How many bags or crates are you selling?`;
      return this.reply(
        sessionId,
        replyText,
        language,
        isInitial ? "sell_produce" : "sell_produce_flow",
        "sell",
        { crop: flow.crop },
        true,
      );
    }

    if (flow.price === undefined || flow.price <= 0) {
      flow.step = "ask_price";
      const replyText = isTwi
        ? `Yoo, ${flow.crop} ${flow.quantity}. Sika sɛn na wopɛ sɛ wotɔn baako?`
        : `Okay, ${flow.quantity} units of ${flow.crop}. How many cedis do you want for each one?`;
      return this.reply(
        sessionId,
        replyText,
        language,
        isInitial ? "sell_produce" : "sell_produce_flow",
        "sell",
        { crop: flow.crop, quantity: flow.quantity },
        true,
      );
    }

    flow.step = "confirm_listing";
    const priceStr = formatCurrency(flow.price);
    const replyText = isTwi
      ? `Wopɛ sɛ mepublish ${flow.crop} ${flow.quantity} a baako yɛ cedis ${priceStr} ato gua no so? Ka aane anaa daabi.`
      : `You want to list ${flow.quantity} units of ${flow.crop} at ${priceStr} cedis each. Should I publish it?`;
    return this.reply(
      sessionId,
      replyText,
      language,
      "sell_produce_confirmation",
      "sell",
      { crop: flow.crop, quantity: flow.quantity, price: flow.price },
      true,
    );
  }

  /**
   * Detect explicit mid-flow edits such as "change price to 60",
   * "make it 30 bags", "actually maize", or "sɛsa boɔ no yɛ 60".
   */
  private tryEditPendingFlow(
    flow: PendingFlow,
    cleaned: string,
  ): boolean {
    const folded = normalizeText(cleaned, true);
    const isEdit =
      /\b(?:change|update|edit|actually|instead|make it|set|correct|fix|sesa)\b/i.test(
        folded,
      );
    if (!isEdit) return false;

    const extracted = extractSellSlots(cleaned);
    let updated = false;

    if (extracted.crop) {
      flow.crop = extracted.crop;
      updated = true;
    }

    const explicitPriceEdit =
      /\b(?:price|cost|cedis?|boo|sika)\b/i.test(folded);
    const explicitQtyEdit =
      /\b(?:qty|quantity|amount|bags?|crates?|sacks?|baskets?|boxes?|units?|nkotokuo|adaka)\b/i.test(
        folded,
      );

    if (explicitPriceEdit && !explicitQtyEdit) {
      const n = extractPrimaryNumber(cleaned);
      if (n !== null && n > 0) {
        flow.price = n;
        updated = true;
      }
    } else if (explicitQtyEdit && !explicitPriceEdit) {
      const n = extractPrimaryNumber(cleaned);
      if (n !== null && Number.isInteger(n) && n > 0) {
        flow.quantity = n;
        updated = true;
      }
    } else {
      if (extracted.quantity !== undefined && extracted.quantity > 0) {
        flow.quantity = extracted.quantity;
        updated = true;
      }
      if (extracted.price !== undefined && extracted.price > 0) {
        flow.price = extracted.price;
        updated = true;
      }
    }

    return updated;
  }

  private isStandaloneCancel(cleaned: string): boolean {
    const folded = normalizeText(cleaned, true);
    // Reject questions like "how to stop armyworms" or negated commands like "don't stop"
    if (classifySpeechAct(cleaned) === "answer") return false;
    if (hasNegationBefore(cleaned, ["cancel", "stop", "gyae", "abort"])) {
      return false;
    }
    return /^(?:please\s+|okay\s+|ok\s+|yoo\s+)?(?:cancel|stop|abort|forget it|never mind|leave it|start over|reset|clear draft|gyae)(?:\s+(?:this|it|that|the listing|selling|flow|all))?[!.,\s]*$/iu.test(
      folded,
    );
  }

  private isFuzzyNavTarget(
    folded: string,
    tokens: string[],
    target: keyof typeof COMMAND_FUZZY_KEYWORDS,
    exactWords: string[],
  ): boolean {
    if (exactWords.some((w) => hasUnicodeWordMatch(folded, normalizeText(w, true)))) {
      return true;
    }
    const fuzzyList = COMMAND_FUZZY_KEYWORDS[target];
    return tokens.some(
      (t) => t.length >= 4 && fuzzyList.some((kw) => fuzzyMatchToken(t, kw)),
    );
  }

  respond(
    userText: string,
    sessionId = "default",
    languageHint = "tw",
  ): AIActionResponse {
    const cleaned = (userText || "").trim();
    let language = this.detectLanguage(cleaned, languageHint);
    let isTwi = language === "tw";

    if (!cleaned) {
      const replyText = isTwi
        ? "Mante wo yie. Mesrɛ wo san ka bio."
        : "I did not catch that. Please say it again.";
      return {
        spokenReply: replyText,
        language,
        intent: "empty",
        navTarget: null,
        slots: {},
        expectsFollowup: false,
      };
    }

    this.recordTurn(sessionId, "user", cleaned);
    const lower = cleaned.toLowerCase();
    const folded = normalizeText(cleaned, true);
    const tokens = tokenize(cleaned, true);
    const mem = this.getMemory(sessionId);

    // 1. Standalone cancel / reset (never hijacks "how to stop pests" or "don't stop")
    if (this.isStandaloneCancel(cleaned)) {
      this.pendingFlow.delete(sessionId);
      this.pendingClarification.delete(sessionId);
      const replyText = isTwi
        ? "Yoo, magyae. Ka biribi foforɔ a wopɛ."
        : "Okay, cancelled. Tell me what you want to do next.";
      return this.reply(sessionId, replyText, language, "cancel");
    }

    // 1b. Resolve pending clarification option selection ("1", "2", "first", "baako", "yes", "no")
    const pendingOpt = this.pendingClarification.get(sessionId);
    if (pendingOpt) {
      const selected = this.resolveOptionChoice(cleaned, pendingOpt.options);
      if (selected === "reject") {
        this.pendingClarification.delete(sessionId);
        const msg = isTwi
          ? "Yoo, mepa wo kyɛw. San ka nea wopɛ wɔ kwan foforɔ so."
          : "Okay, my mistake. Please tell me again what you would like to do.";
        return this.reply(sessionId, msg, pendingOpt.language, "cancel");
      }
      if (selected) {
        this.pendingClarification.delete(sessionId);
        const activeLang = pendingOpt.language;
        const activeTwi = activeLang === "tw";
        if (selected.kind === "command" && selected.intent) {
          if (selected.intent === "sell_produce") {
            const newFlow: PendingFlow = {
              step: "ask_crop",
              language: activeLang,
              crop: selected.crop,
            };
            this.pendingFlow.set(sessionId, newFlow);
            return this.advanceSellFlow(sessionId, newFlow, activeLang, true);
          }
          const cmdReply =
            selected.intent === "check_market"
              ? activeTwi
                ? `Merebue Market no so ma woahwɛ ${selected.crop || "nnɔbae"} prices seesei.`
                : `Opening the market so you can check ${selected.crop || "crop"} prices.`
              : selected.intent === "find_transport"
                ? activeTwi
                  ? "Merebue Transport faako ama woanya lɔre anaa okada."
                  : "Opening transport so we can find a truck or rider near you."
                : selected.intent === "open_map"
                  ? activeTwi
                    ? "Merebue Map no so ama woahwɛ baabi a wowɔ."
                    : "Opening the map to show your location."
                  : selected.intent === "open_profile"
                    ? activeTwi
                      ? "Merebue wo Profile ne wo din ho nsɛm."
                      : "Opening your profile."
                    : selected.intent === "open_settings"
                      ? activeTwi
                        ? "Merebue Settings (nhyehyɛe) no."
                        : "Opening your settings."
                      : activeTwi
                        ? "Meresan akɔ fie (Home)."
                        : "Going back to Home.";
          return this.reply(
            sessionId,
            cmdReply,
            activeLang,
            selected.intent,
            selected.navTarget ?? null,
            selected.crop ? { crop: selected.crop } : {},
          );
        }
        if (selected.kind === "market_crop" && selected.crop) {
          const msg = activeTwi
            ? `Merebue Market no so ma woahwɛ ${selected.crop} prices.`
            : `Opening the market so you can check ${selected.crop} prices.`;
          return this.reply(
            sessionId,
            msg,
            activeLang,
            "check_market",
            "market",
            { crop: selected.crop },
          );
        }
        if (selected.kind === "sell_crop" && selected.crop) {
          const existingFlow = this.pendingFlow.get(sessionId);
          const flowObj: PendingFlow = existingFlow ?? {
            step: "ask_quantity",
            language: activeLang,
          };
          flowObj.crop = selected.crop;
          this.pendingFlow.set(sessionId, flowObj);
          return this.advanceSellFlow(sessionId, flowObj, activeLang, !existingFlow);
        }
        if (selected.kind === "knowledge" && selected.knowledgeId) {
          const entry = getKnowledgeById(selected.knowledgeId);
          if (entry) {
            return this.reply(
              sessionId,
              activeTwi ? entry.tw : entry.en,
              activeLang,
              "open_qa",
              null,
              { topic: entry.topic, ...(entry.crop ? { crop: entry.crop } : {}) },
            );
          }
        }
      } else {
        // User spoke a fresh utterance instead of picking a number; clear stale options and re-evaluate
        this.pendingClarification.delete(sessionId);
      }
    }

    // 2. Active guided selling flow handling (with mid-flow QA, editing & confirmation)
    const flow = this.pendingFlow.get(sessionId);
    if (flow) {
      language = this.detectLanguage(cleaned, flow.language || language);
      isTwi = language === "tw";

      // Check for contextual draft questions without losing the flow
      if (
        /\b(?:total|how much will i|how much is that|my draft|what did i enter|summary|review)\b/i.test(
          folded,
        )
      ) {
        const crop = flow.crop ?? (isTwi ? "nnɔbae" : "produce");
        const total =
          flow.quantity !== undefined && flow.price !== undefined
            ? flow.quantity * flow.price
            : null;
        const summary =
          total !== null
            ? isTwi
              ? `Wo draft ne ${crop} ${flow.quantity} a baako yɛ cedis ${formatCurrency(flow.price!)}, ne nyinaa yɛ cedis ${formatCurrency(total)}.`
              : `Your draft is ${flow.quantity} units of ${crop} at ${formatCurrency(flow.price!)} cedis each, totaling ${formatCurrency(total)} cedis.`
            : isTwi
              ? `Wo draft seesei: crop=${crop}${flow.quantity ? `, quantity=${flow.quantity}` : ""}${flow.price ? `, price=${flow.price}` : ""}.`
              : `Your current draft has crop: ${crop}${flow.quantity ? `, quantity: ${flow.quantity}` : ""}${flow.price ? `, price: ${formatCurrency(flow.price)} cedis` : ""}.`;
        const currentSlots: Record<string, unknown> = {};
        if (flow.crop) currentSlots.crop = flow.crop;
        if (flow.quantity !== undefined) currentSlots.quantity = flow.quantity;
        if (flow.price !== undefined) currentSlots.price = flow.price;
        if (total !== null) currentSlots.total = Number(total.toFixed(2));
        return this.reply(
          sessionId,
          summary,
          language,
          "sell_produce_flow",
          "sell",
          currentSlots,
          true,
        );
      }

      // Allow mid-flow slot edits ("change price to 60", "actually 30 bags")
      if (this.tryEditPendingFlow(flow, cleaned)) {
        return this.advanceSellFlow(sessionId, flow, language, false);
      }

      // If user asks an unrelated question or math problem mid-flow, answer without destroying draft
      if (
        flow.step !== "confirm_listing" &&
        classifySpeechAct(cleaned) === "answer" &&
        extractPrimaryNumber(cleaned) === null &&
        !(flow.step === "ask_crop" && extractCrop(cleaned) !== null)
      ) {
        const qa = this.answerLocally(cleaned, language, sessionId);
        if (qa) {
          return this.reply(
            sessionId,
            qa.reply,
            language,
            "open_qa",
            null,
            qa.slots,
            true,
          );
        }
      }

      if (flow.step === "confirm_listing") {
        const decision = this.confirmationChoice(cleaned);
        const slots = {
          crop: flow.crop,
          quantity: flow.quantity,
          price: flow.price,
        };
        if (decision === null) {
          // Check if the user asked a question (e.g. "what is the total?" or "why confirm?")
          const qa =
            classifySpeechAct(cleaned) === "answer"
              ? this.answerLocally(cleaned, language, sessionId)
              : null;
          if (qa) {
            return this.reply(
              sessionId,
              qa.reply,
              language,
              "open_qa",
              null,
              qa.slots,
              true,
            );
          }

          const replyText = isTwi
            ? "Mesrɛ wo, ka sɛ aane sɛ wopɛ sɛ mepublish listing no, anaa daabi."
            : "Please say yes to publish this listing, or no to cancel.";
          return this.reply(
            sessionId,
            replyText,
            language,
            "sell_produce_confirmation",
            "sell",
            slots,
            true,
          );
        }

        if (!decision) {
          this.pendingFlow.delete(sessionId);
          const replyText = isTwi
            ? "Yoo, merempublish. Wɔamfa listing biara anto gua."
            : "Okay, I will not publish it. No listing was created.";
          return this.reply(
            sessionId,
            replyText,
            language,
            "sell_produce_cancelled",
            "sell",
            slots,
          );
        }

        const result = this.executeToolCall({
          name: "publish_produce_listing",
          arguments: slots,
          confirmedByUser: true,
        });
        this.pendingFlow.delete(sessionId);
        if (result.status === "succeeded") {
          const replyText = isTwi
            ? `Yoo, wɔatɔn ${flow.quantity} ${flow.crop} ato gua.`
            : `Your listing for ${flow.quantity} units of ${flow.crop} at ${formatCurrency(flow.price!)} cedis each has been published.`;
          return this.reply(
            sessionId,
            replyText,
            language,
            "sell_produce_complete",
            "market",
            { ...slots, ...result.data },
          );
        }

        const replyText = isTwi
          ? "GHarvest gua no nni connection seesei, enti wɔamfa listing no anto gua."
          : "I could not publish the listing because the GHarvest marketplace is not connected. Nothing was published.";
        return this.reply(
          sessionId,
          replyText,
          language,
          "sell_produce_unavailable",
          "sell",
          slots,
        );
      }

      if (flow.step === "ask_crop") {
        const extracted = extractSellSlots(cleaned);
        if (!extracted.crop) {
          const cropSuggestions = suggestCrops(cleaned, 3, 0.56);
          if (cropSuggestions.length > 0 && cropSuggestions[0].score < 0.88) {
            const options: ClarificationOption[] = cropSuggestions.map((m, idx) => ({
              index: idx + 1,
              label: m.item.label,
              kind: "sell_crop",
              crop: m.item.payload,
            }));
            this.pendingClarification.set(sessionId, {
              options,
              language,
              forSellFlowCrop: true,
            });
            const prompt = formatOptionsForTTS(options, language, cleaned);
            return this.reply(
              sessionId,
              prompt,
              language,
              "clarify_options",
              "sell",
              {
                options: options.map((o) => o.label),
                heard: cleaned,
              },
              true,
            );
          }
        }
        flow.crop =
          extracted.crop ||
          cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
        if (extracted.quantity !== undefined) flow.quantity = extracted.quantity;
        if (extracted.price !== undefined) flow.price = extracted.price;
        if (extracted.unit) flow.unit = extracted.unit;
        return this.advanceSellFlow(sessionId, flow, language, false);
      }

      if (flow.step === "ask_quantity") {
        const quantity = extractPrimaryNumber(cleaned);
        if (quantity === null || !Number.isInteger(quantity) || quantity <= 0) {
          const replyText = isTwi
            ? "Mesrɛ wo ka dodow no, te sɛ nkotokuo edu."
            : "Please say the number of bags or crates, like 10.";
          return this.reply(
            sessionId,
            replyText,
            language,
            "sell_produce_flow",
            "sell",
            { crop: flow.crop },
            true,
          );
        }
        const extracted = extractSellSlots(cleaned);
        flow.quantity = quantity;
        if (extracted.price !== undefined && extracted.price !== quantity) {
          flow.price = extracted.price;
        }
        return this.advanceSellFlow(sessionId, flow, language, false);
      }

      if (flow.step === "ask_price") {
        const price = extractPrimaryNumber(cleaned);
        if (price === null || price <= 0) {
          const replyText = isTwi
            ? "Mesrɛ wo ka boɔ a wopɛ sɛ wode tɔn baako."
            : "Please say a price greater than zero in cedis.";
          return this.reply(
            sessionId,
            replyText,
            language,
            "sell_produce_flow",
            "sell",
            { crop: flow.crop, quantity: flow.quantity },
            true,
          );
        }
        flow.price = price;
        return this.advanceSellFlow(sessionId, flow, language, false);
      }
    }

    // 3. Voice / text language switch commands
    if (/^(?:please\s+)?(?:speak|switch to|use|change language to|talk in|kasa)\s+(?:asante\s+)?twi[!.,\s]*$/i.test(folded)) {
      language = "tw";
      isTwi = true;
      return this.reply(
        sessionId,
        "Yoo! Seesei yɛbɛkasa Asante Twi. Mɛboa wo dɛn?",
        "tw",
        "switch_language",
        null,
        { language: "tw" },
      );
    }
    if (/^(?:please\s+)?(?:speak|switch to|use|change language to|talk in|kasa)\s+(?:ghanaian\s+)?english[!.,\s]*$/i.test(folded)) {
      language = "en-GH";
      isTwi = false;
      return this.reply(
        sessionId,
        "Okay! I have switched to Ghanaian English. How can I help?",
        "en-GH",
        "switch_language",
        null,
        { language: "en-GH" },
      );
    }

    // 3b. Local in-session farm notebook (reminders/tasks) & expense/sale ledger
    const notebookResult = this.notebook.tryHandle(sessionId, cleaned, language);
    if (notebookResult) {
      return this.reply(
        sessionId,
        notebookResult.reply,
        language,
        notebookResult.intent,
        null,
        notebookResult.slots,
      );
    }

    // 3c. Compound command support: e.g. "open market and remind me to buy NPK"
    const compoundNoteMatch = cleaned.match(
      /^(open|go to|take me to)\s+(market|sell|transport|map|profile|settings|home)\s+(?:and|then)\s+(remind me(?:\s+to)?\s+.+|add note:?\s+.+|log (?:expense|sale).+)$/i,
    );
    if (compoundNoteMatch) {
      const target = compoundNoteMatch[2].toLowerCase();
      const noteAction = this.notebook.tryHandle(
        sessionId,
        compoundNoteMatch[3].trim(),
        language,
      );
      if (noteAction) {
        const navReply = isTwi
          ? `Merebue ${target}. ${noteAction.reply}`
          : `Opening ${target}. ${noteAction.reply}`;
        return this.reply(
          sessionId,
          navReply,
          language,
          target === "market" ? "check_market" : `open_${target}`,
          target,
          noteAction.slots,
        );
      }
    }

    // 3d. Meta / repeat / capabilities
    if (/\b(?:repeat|say that again|what did you say|san ka bio)\b/i.test(folded)) {
      const replyText = mem.lastAssistantReply
        ? mem.lastAssistantReply
        : isTwi
          ? "Me nnka hwee ɛ. Ka sɛ bue gua, tɔn nnɔbae, anaa bisa me asɛm."
          : "I have not said anything yet. Ask me a farming question or say open market, sell crops, or find transport.";
      return this.reply(sessionId, replyText, language, "meta_repeat");
    }

    if (
      /\b(?:what can you do|who are you|help me|how do you work|dɛn na wobɛtumi|hwan ne wo)\b/i.test(
        folded,
      )
    ) {
      const replyText = isTwi
        ? "Me ne Kofi. Metumi abue screens, maboa wo atɔn nnɔbae, mabu akonta ne break-even, makyerɛ Ghana dua berɛ (zones), mayɛ crop diagnosis, makora session notes ne expenses, na mabua afuo, mmoa, ne MoMo ahobammɔ ho nsɛm wɔ Twi ne English mu."
        : "I am Kofi, your local zero-API voice assistant. I can navigate the app, guide produce listings with confirmation, calculate totals/profit/break-even/seed rates, give Ghana zone planting calendars, run multi-symptom crop diagnostics, keep session notes & an expense/sale ledger, and answer farming, livestock, climate, and MoMo safety questions in Twi and English.";
      return this.reply(sessionId, replyText, language, "open_qa");
    }

    // 4. Multi-turn crop anaphora ("what about maize?" after market check)
    const anaphoraMatch = folded.match(
      /^(?:what about|how about|and|also|na)\s+([a-z\s]+?)(?:\s+nso)?\??$/i,
    );
    if (anaphoraMatch) {
      const nextCrop = extractCrop(anaphoraMatch[1]);
      if (nextCrop && mem.lastIntent === "check_market") {
        const replyText = isTwi
          ? `Merebue gua no so ama woahwɛ ${nextCrop} boɔ.`
          : `Opening the market so you can check ${nextCrop} prices.`;
        return this.reply(
          sessionId,
          replyText,
          language,
          "check_market",
          "market",
          { crop: nextCrop },
        );
      }
      if (nextCrop && mem.lastIntent === "sell_produce") {
        const newFlow: PendingFlow = {
          step: "ask_quantity",
          crop: nextCrop,
          language,
        };
        this.pendingFlow.set(sessionId, newFlow);
        return this.advanceSellFlow(sessionId, newFlow, language, true);
      }
    }

    // 5. Intelligent EXECUTE vs. ANSWER routing
    const speechAct = classifySpeechAct(cleaned);

    // If it's clearly a question, calculation, or farming advice request, ANSWER first!
    if (speechAct === "answer") {
      const answer = this.answerLocally(cleaned, language, sessionId);
      if (answer) {
        return this.reply(
          sessionId,
          answer.reply,
          language,
          "open_qa",
          null,
          answer.slots,
        );
      }
    }

    // Check greetings early for pure social utterances
    if (
      speechAct === "social" ||
      (/^(?:akwaaba|hello|hi|hey|good morning|good afternoon|good evening|meda wo akye)\b/i.test(
        lower,
      ) &&
        tokens.length <= 4)
    ) {
      const isThanks = /\b(?:thank|thanks|medaase|meda wo ase)\b/i.test(lower);
      const replyText = isThanks
        ? isTwi
          ? "Ɛyɛ! Ka sɛ wohia mmoa foforɔ biara."
          : "You are welcome! Let me know anytime you need help."
        : isTwi
          ? "Akwaaba! Ka sɛ bue gua, tɔn nnɔbae, anaa hwehwɛ lɔre na mɛboa wo."
          : "Welcome! Say open market, sell crops, or find transport and I will take you there.";
      return this.reply(sessionId, replyText, language, "greeting");
    }

    const crop = extractCrop(cleaned);

    // 6. Execute: SELL (supports one-shot multi-slot & negation awareness!)
    const wantsSell =
      ["sell", "tɔn", "metɔn", "list produce", "post listing"].some((word) =>
        lower.includes(word),
      ) || /\b(?:ton|meton)\b/i.test(folded);
    if (wantsSell && speechAct === "execute") {
      if (hasNegationBefore(cleaned, ["sell", "list", "post", "ton", "meton"])) {
        const replyText = isTwi
          ? "Yoo, merentɔn hwee. Ka nea wopɛ sɛ meyɛ."
          : "Okay, I will not start a listing. Tell me what you would like to do instead.";
        return this.reply(sessionId, replyText, language, "cancel");
      }

      const extracted = extractSellSlots(cleaned);
      const newFlow: PendingFlow = {
        step: "ask_crop",
        language,
        crop: extracted.crop,
        quantity: extracted.quantity,
        price: extracted.price,
        unit: extracted.unit,
      };
      this.pendingFlow.set(sessionId, newFlow);
      return this.advanceSellFlow(sessionId, newFlow, language, true);
    }

    // 7. Execute: MARKET
    const wantsMarket =
      this.isFuzzyNavTarget(folded, tokens, "market", [
        "price",
        "market",
        "gua",
        "boɔ",
        "how much",
      ]) && speechAct === "execute";
    if (wantsMarket) {
      if (hasNegationBefore(cleaned, ["market", "gua", "price"])) {
        const replyText = isTwi
          ? "Yoo, merembue gua no. Ka nea wopɛ."
          : "Okay, I will not open the market. Let me know what you need.";
        return this.reply(sessionId, replyText, language, "cancel");
      }
      const replyText = isTwi
        ? `Merebue gua no so ama woahwɛ ${crop || "nnɔbae"} boɔ.`
        : `Opening the market so you can check ${crop || "crop"} prices.`;
      return this.reply(
        sessionId,
        replyText,
        language,
        "check_market",
        "market",
        crop ? { crop } : {},
      );
    }

    // 8. Execute: TRANSPORT
    const wantsTransport =
      this.isFuzzyNavTarget(folded, tokens, "transport", [
        "transport",
        "truck",
        "rider",
        "lorry",
        "lɔre",
        "okada",
        "aboboyaa",
      ]) && speechAct === "execute";
    if (wantsTransport) {
      if (
        hasNegationBefore(cleaned, [
          "transport",
          "truck",
          "rider",
          "lorry",
          "lore",
          "okada",
          "aboboyaa",
        ])
      ) {
        const replyText = isTwi
          ? "Yoo, merenhwehwɛ lɔre."
          : "Okay, I will not open transport.";
        return this.reply(sessionId, replyText, language, "cancel");
      }
      const replyText = isTwi
        ? "Merebue akwantuo faako ama woanya lɔre anaa okada."
        : "Opening transport so we can find a truck or rider near you.";
      return this.reply(
        sessionId,
        replyText,
        language,
        "find_transport",
        "transport",
      );
    }

    // 9. Execute: MAP
    if (
      ["map", "location", "where am i", "asase mfonyin"].some((word) =>
        folded.includes(normalizeText(word, true)),
      ) &&
      speechAct === "execute"
    ) {
      const replyText = isTwi
        ? "Merebue map no so ama woahwɛ baabi a wowɔ."
        : "Opening the map to show your location.";
      return this.reply(sessionId, replyText, language, "open_map", "map");
    }

    // 10. Execute: PROFILE
    if (
      this.isFuzzyNavTarget(folded, tokens, "profile", ["profile", "account"]) &&
      speechAct === "execute"
    ) {
      const replyText = isTwi
        ? "Merebue wo profile ne wo din ho nsɛm."
        : "Opening your profile.";
      return this.reply(
        sessionId,
        replyText,
        language,
        "open_profile",
        "profile",
      );
    }

    // 11. Execute: SETTINGS
    if (
      this.isFuzzyNavTarget(folded, tokens, "settings", [
        "settings",
        "nhyehyɛe",
        "preferences",
      ]) &&
      speechAct === "execute"
    ) {
      const replyText = isTwi ? "Merebue nhyehyɛe no." : "Opening your settings.";
      return this.reply(
        sessionId,
        replyText,
        language,
        "open_settings",
        "settings",
      );
    }

    // 12. Execute: GO BACK (uses real navigation history stack!) / HOME
    if (
      /\b(?:go back|previous screen|previous page|back)\b/i.test(folded) &&
      mem.navStack.length > 0 &&
      speechAct === "execute"
    ) {
      const prev = mem.navStack.pop()!;
      mem.lastNavTarget = prev;
      const replyText = isTwi
        ? `Meresan akɔ ${prev} screen no so.`
        : `Going back to the ${prev} screen.`;
      return this.reply(sessionId, replyText, language, "go_back", prev);
    }

    if (
      ["home", "fie", "dashboard", "go back"].some((word) =>
        folded.includes(normalizeText(word, true)),
      ) &&
      speechAct === "execute"
    ) {
      const replyText = isTwi
        ? "Meresan akɔ fie. Ka sɛ gua, tɔn, anaa lɔre sɛ wohia mmoa."
        : "Going back to Home. Say market, sell, or transport anytime.";
      return this.reply(sessionId, replyText, language, "go_home", "home");
    }

    // 13. Secondary knowledge / calculator pass (catches statements without "?" )
    const localAnswer = this.answerLocally(cleaned, language, sessionId);
    if (localAnswer) {
      return this.reply(
        sessionId,
        localAnswer.reply,
        language,
        "open_qa",
        null,
        localAnswer.slots,
      );
    }

    // 13b. High-sensitivity ASR / typo recovery -> auto-run high confidence or propose TTS options!
    const cmdMatches = suggestCommands(cleaned, 3, 0.56);
    const cropMatches = suggestCrops(cleaned, 2, 0.58);
    const topicMatches = suggestKnowledgeTopics(cleaned, 2);

    // If single command is very high confidence (e.g., "ma ket", "trans pot", "set tings") with clear lead
    if (
      cmdMatches.length > 0 &&
      cmdMatches[0].score >= 0.84 &&
      (cmdMatches.length === 1 || cmdMatches[0].score - cmdMatches[1].score >= 0.1)
    ) {
      const top = cmdMatches[0].item.payload;
      const topCrop = crop ?? (cropMatches[0]?.score >= 0.78 ? cropMatches[0].item.payload : undefined);
      if (top.intent === "sell_produce") {
        const extracted = extractSellSlots(cleaned);
        const newFlow: PendingFlow = {
          step: "ask_crop",
          language,
          crop: extracted.crop ?? topCrop,
          quantity: extracted.quantity,
          price: extracted.price,
          unit: extracted.unit,
        };
        this.pendingFlow.set(sessionId, newFlow);
        return this.advanceSellFlow(sessionId, newFlow, language, true);
      }
      const autoReply =
        top.intent === "check_market"
          ? isTwi
            ? `Merebue Market no so ma woahwɛ ${topCrop || "nnɔbae"} prices.`
            : `Opening the market so you can check ${topCrop || "crop"} prices.`
          : top.intent === "find_transport"
            ? isTwi
              ? "Merebue Transport faako ama woanya lɔre anaa okada."
              : "Opening transport so we can find a truck or rider near you."
            : top.intent === "open_map"
              ? isTwi
                ? "Merebue Map no so."
                : "Opening the map to show your location."
              : top.intent === "open_profile"
                ? isTwi
                  ? "Merebue wo Profile."
                  : "Opening your profile."
                : top.intent === "open_settings"
                  ? isTwi
                    ? "Merebue Settings (nhyehyɛe) no."
                    : "Opening your settings."
                  : isTwi
                    ? "Meresan akɔ fie (Home)."
                    : "Going back to Home.";
      return this.reply(
        sessionId,
        autoReply,
        language,
        top.intent,
        top.navTarget,
        topCrop ? { crop: topCrop } : {},
      );
    }

    // Build up to 3 blended selectable options for TTS confirmation
    const proposed: ClarificationOption[] = [];
    const seenLabels = new Set<string>();
    const addOption = (opt: Omit<ClarificationOption, "index">): void => {
      const key = opt.label.toLowerCase();
      if (seenLabels.has(key) || proposed.length >= 3) return;
      seenLabels.add(key);
      proposed.push({ ...opt, index: proposed.length + 1 });
    };

    for (const cm of cmdMatches) {
      addOption({
        label: isTwi ? cm.item.payload.labelTw : cm.item.payload.labelEn,
        kind: "command",
        intent: cm.item.payload.intent,
        navTarget: cm.item.payload.navTarget,
        crop: crop ?? undefined,
      });
    }
    for (const cr of cropMatches) {
      if (proposed.length >= 3) break;
      addOption({
        label: isTwi
          ? `Hwɛ ${cr.item.label} prices wɔ Market`
          : `Check ${cr.item.label} prices`,
        kind: "market_crop",
        crop: cr.item.payload,
      });
      if (proposed.length < 3 && cmdMatches.length === 0) {
        addOption({
          label: isTwi ? `Tɔn ${cr.item.label} (Sell)` : `Sell ${cr.item.label}`,
          kind: "sell_crop",
          crop: cr.item.payload,
        });
      }
    }
    for (const tm of topicMatches) {
      if (proposed.length >= 3) break;
      if (tm.score >= 1.8) {
        const prettyTopic = tm.entry.topic.replace(/_/g, " ");
        addOption({
          label: isTwi ? `Bisa ${prettyTopic}` : `Help with ${prettyTopic}`,
          kind: "knowledge",
          knowledgeId: tm.entry.id,
        });
      }
    }

    if (proposed.length > 0) {
      this.pendingClarification.set(sessionId, {
        options: proposed,
        language,
      });
      const prompt = formatOptionsForTTS(proposed, language, cleaned);
      return this.reply(
        sessionId,
        prompt,
        language,
        "clarify_options",
        null,
        {
          options: proposed.map((o) => o.label),
          heard: cleaned,
        },
        true,
      );
    }

    // 14. Honest fallback when neither a clear action nor verified local answer exists
    const replyText = isTwi
      ? "Mete wo. Ka sɛ bue Market, tɔn nnɔbae, hwehwɛ lɔre, anaa kɔ fie. Wobɛtumi nso abisa afuo ho nsɛm anaa calculations."
      : "I am listening. You can say open market, sell crops, find transport, or go home—anaa ask me farming questions or calculations.";
    return this.reply(sessionId, replyText, language, "fallback");
  }

  private resolveOptionChoice(
    text: string,
    options: ClarificationOption[],
  ): ClarificationOption | "reject" | null {
    const normalized = text.toLowerCase().replace(/[.!?,']/g, "").trim();
    if (/^(?:no|nope|none|neither|daabi|cancel|gyae)$/.test(normalized)) {
      return "reject";
    }
    if (
      options.length === 1 &&
      /^(?:yes|yeah|yep|ok|okay|sure|correct|aane|yoo|yɛ)$/.test(normalized)
    ) {
      return options[0];
    }
    const digit = normalized.match(/^(?:option\s+|number\s+|#\s*)?([1-3])$/);
    if (digit) {
      const idx = Number.parseInt(digit[1], 10);
      return options.find((o) => o.index === idx) ?? null;
    }
    if (/^(?:first|one|baako|1st|the first(?: one)?)$/.test(normalized)) {
      return options[0] ?? null;
    }
    if (/^(?:second|two|mmienu|2nd|the second(?: one)?)$/.test(normalized)) {
      return options[1] ?? null;
    }
    if (/^(?:third|three|mmiɛnsa|mmiensa|3rd|the third(?: one)?)$/.test(normalized)) {
      return options[2] ?? null;
    }
    // Check if user repeated the option's label or crop name
    for (const opt of options) {
      if (opt.crop && normalizeText(text, true).includes(opt.crop.toLowerCase())) {
        return opt;
      }
    }
    return null;
  }
}
