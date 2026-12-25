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
import { type DeepSearchReport, runDeepSearch } from "./deepSearch.js";
import { LocalFarmNotebook } from "./farmTools.js";
import {
  type GHarvestPlatformAdapter,
  type SpeechRate,
  type UserRole,
  UnavailableGHarvestPlatformAdapter,
  buildYellowLeafFollowupReply,
  detectSpeechRateToggle,
  detectUserRole,
  extractAvailability,
  extractLeafPosition,
  extractProduceLocation,
  extractTransportSlots,
  extractUnit,
  formatSlowSpeech,
  getRoleLabel,
  getRoleNextStepGuidance,
  isBulkSourcingQuery,
  isBuyerDiscoveryQuery,
  isTransportLogisticsRequest,
  isVagueYellowLeavesQuery,
  matchAppGuide,
  tryHandleOrderQuery,
} from "./gharvestFlows.js";
import {
  type KidAgeBand,
  type KidGuide,
  type KidProgress,
  KidProgressStore,
  buildKidGuide,
  detectKidAgeBand,
  gradeKidQuizAnswer,
  isKidExplainRequest,
  listKidTopics,
} from "./kidTutor.js";
import {
  getKnowledgeById,
  searchKnowledge,
  suggestKnowledgeTopics,
} from "./knowledgeBase.js";
import { LiveMemoryStore } from "./memory.js";
import {
  type NewsArticle,
  type NewsCheckResult,
  clearNewsSession,
  fetchLatestNews,
  getCachedNews,
} from "./newsFeed.js";
import {
  type AppNotification,
  type CreateNotificationInput,
  LocalNotificationCenter,
} from "./notifications.js";
import { LocalStateStore } from "./persistence.js";
import { type PriceQuote, type PriceTrend, PriceTracker } from "./priceTracker.js";
import { type ScamCheckResult, checkScamMessage } from "./scamChecker.js";
import {
  type ScreenAnalysis,
  type ScreenSnapshotInput,
  LocalScreenContextStore,
} from "./screenReader.js";
import { type SummaryMode, type SummaryResult, summarizeText } from "./summarizer.js";
import { type WeatherForecast, fetchGhanaWeather, resolveGhanaCity } from "./weather.js";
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
  step:
    | "ask_crop"
    | "ask_quantity"
    | "ask_price"
    | "ask_location"
    | "ask_availability"
    | "confirm_listing";
  language: string;
  crop?: string;
  quantity?: number;
  price?: number;
  unit?: string;
  location?: string;
  availability?: string;
}

interface PendingTransportFlow {
  step:
    | "ask_pickup"
    | "ask_delivery"
    | "ask_quantity"
    | "ask_vehicle"
    | "ask_date"
    | "ask_loading"
    | "confirm_transport";
  language: string;
  crop?: string;
  pickupLocation?: string;
  deliveryLocation?: string;
  quantity?: number;
  unit?: string;
  vehicleType?: string;
  collectionDate?: string;
  loadingNotes?: string;
  multiFarm?: boolean;
}

interface PendingDiagnosis {
  crop?: string;
  symptom: "yellow_leaves";
  language: string;
}

interface SessionMemory {
  lastIntent?: string;
  lastNavTarget?: string;
  navStack: string[];
  lastCrop?: string;
  lastAssistantReply?: string;
  userRole?: UserRole;
  speechRate?: SpeechRate;
  lastSellDraft?: Omit<PendingFlow, "step">;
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
  platformAdapter?: GHarvestPlatformAdapter;
  stateDir?: string;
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
    // Fante, Akuapem & Bono everyday markers
    "nyim",
    "ebue",
    "ebɛyɛ",
    "mepɛ",
    "medaase paa",
    "bra ha",
    "kɔfie",
    "kɔgua",
    "wiem tebea",
    "kaseɛbɔ",
    "mmofra",
    "ayekoo",
    "yɛbɛkɔ",
    "maame",
    "paapa",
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
  readonly platformAdapter: GHarvestPlatformAdapter;
  private readonly sessions = new Map<string, ConversationTurn[]>();
  private readonly pendingFlow = new Map<string, PendingFlow>();
  private readonly pendingTransportFlow = new Map<string, PendingTransportFlow>();
  private readonly pendingDiagnosis = new Map<string, PendingDiagnosis>();
  private readonly memory = new Map<string, SessionMemory>();
  private readonly pendingClarification = new Map<string, PendingClarification>();
  private readonly stateStore: LocalStateStore;
  private readonly notebook = new LocalFarmNotebook();
  private readonly liveMemory = new LiveMemoryStore();
  private readonly notifications = new LocalNotificationCenter();
  private readonly screenContext = new LocalScreenContextStore();
  private readonly prices = new PriceTracker();
  private readonly kidProgress = new KidProgressStore();
  private readonly lastNewsBySession = new Map<string, NewsArticle[]>();
  private readonly pendingKidQuizTopic = new Map<string, string>();
  private readonly turnStartTimes = new Map<string, number>();
  private readonly activeTurnQuery = new Map<string, string>();
  private readonly activeTurnRecalled = new Map<string, string[]>();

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
    this.platformAdapter =
      options.platformAdapter ?? new UnavailableGHarvestPlatformAdapter();

    // Load persisted local state & hook atomic debounced saves
    this.stateStore = new LocalStateStore(options.stateDir);
    this.liveMemory.importState(this.stateStore.getSection("memory"));
    this.notebook.importState(this.stateStore.getSection("farmTools"));
    this.notifications.importState(this.stateStore.getSection("notifications"));
    this.prices.importState(this.stateStore.getSection("prices"));
    this.kidProgress.importState(this.stateStore.getSection("kidProgress"));

    this.stateStore.registerExporter("memory", () => this.liveMemory.exportState());
    this.stateStore.registerExporter("farmTools", () => this.notebook.exportState());
    this.stateStore.registerExporter("notifications", () => this.notifications.exportState());
    this.stateStore.registerExporter("prices", () => this.prices.exportState());
    this.stateStore.registerExporter("kidProgress", () => this.kidProgress.exportState());

    const markDirty = (): void => this.stateStore.markDirty();
    this.liveMemory.setOnChange(markDirty);
    this.notebook.setOnChange(markDirty);
    this.notifications.setOnChange(markDirty);
    this.prices.setOnChange(markDirty);
    this.kidProgress.setOnChange(markDirty);
  }

  flushState(): void {
    this.stateStore.flushSync();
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
    let finalText =
      language === "en-GH"
        ? this.codeSwitch(text, intent)
        : blendTwiReply(text);
    const mem = this.getMemory(sessionId);
    if (mem.speechRate === "slow") {
      finalText = formatSlowSpeech(finalText);
    }
    this.recordTurn(sessionId, "assistant", finalText);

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

    const finalSlots: Record<string, unknown> = { ...slots };
    if (mem.speechRate === "slow" && finalSlots.speech_rate === undefined) {
      finalSlots.speech_rate = "slow";
    }
    const activeRole = this.getUserRole(sessionId);
    if (activeRole && finalSlots.user_role === undefined) {
      finalSlots.user_role = activeRole;
    }
    const urgentAlerts = this.notifications.getActionRequired(sessionId);
    if (
      urgentAlerts.length > 0 &&
      !intent.startsWith("notifications_") &&
      finalSlots.pending_alerts === undefined
    ) {
      finalSlots.pending_alerts = urgentAlerts.slice(0, 5).map((n) => ({
        id: n.id,
        title: n.title,
        priority: n.priority,
        requiresAction: n.requiresAction,
      }));
    }

    // Record concise live reasoning step for explainability & debugging
    const startedAt = this.turnStartTimes.get(sessionId);
    const activeQuery = this.activeTurnQuery.get(sessionId);
    if (startedAt !== undefined && activeQuery) {
      const recalled = this.activeTurnRecalled.get(sessionId) ?? [];
      const durationMs = Number((performance.now() - startedAt).toFixed(2));
      const confidence: "high" | "medium" | "low" =
        intent === "fallback" || intent === "empty"
          ? "low"
          : intent === "clarify_options"
            ? "medium"
            : "high";
      this.liveMemory.recordReasoning(sessionId, {
        query: activeQuery,
        observed: `${activeQuery.slice(0, 90)} [${language}]`,
        recalled,
        inferred:
          navTarget !== null
            ? `Action command targeting "${navTarget}"`
            : `Intent "${intent}"`,
        decision: navTarget ? `${intent} -> ${navTarget}` : intent,
        confidence,
        durationMs,
      });
      this.turnStartTimes.delete(sessionId);
      this.activeTurnQuery.delete(sessionId);
      this.activeTurnRecalled.delete(sessionId);
    }

    if (typeof finalSlots.topic === "string") {
      this.liveMemory.recordTopic(sessionId, finalSlots.topic);
    }
    if (typeof finalSlots.crop === "string") {
      this.liveMemory.recordEntity(sessionId, finalSlots.crop);
    }

    return {
      spokenReply: finalText,
      language,
      intent,
      navTarget,
      slots: finalSlots,
      expectsFollowup,
    };
  }

  getHistory(sessionId = "default"): ConversationTurn[] {
    return (this.sessions.get(sessionId) ?? []).map((turn) => ({ ...turn }));
  }

  resetSession(sessionId = "default"): void {
    this.sessions.delete(sessionId);
    this.pendingFlow.delete(sessionId);
    this.pendingTransportFlow.delete(sessionId);
    this.pendingDiagnosis.delete(sessionId);
    this.memory.delete(sessionId);
    this.pendingClarification.delete(sessionId);
    this.notebook.clearSession(sessionId);
    this.liveMemory.clearSession(sessionId);
    this.notifications.clearSession(sessionId);
    this.screenContext.clearSession(sessionId);
    this.lastNewsBySession.delete(sessionId);
    this.pendingKidQuizTopic.delete(sessionId);
    this.prices.clearSession(sessionId);
    this.kidProgress.clearSession(sessionId);
    clearNewsSession(sessionId);
  }

  setUserRole(sessionId: string, role: UserRole): void {
    this.getMemory(sessionId).userRole = role;
    this.liveMemory.rememberFact(sessionId, "user_role", role, "profile");
  }

  getUserRole(sessionId = "default"): UserRole | undefined {
    const inMem = this.memory.get(sessionId)?.userRole;
    if (inMem) return inMem;
    const saved = this.liveMemory
      .listFacts(sessionId)
      .find((f) => f.key === "user_role")?.value;
    if (
      saved === "farmer" ||
      saved === "buyer" ||
      saved === "transporter" ||
      saved === "stakeholder"
    ) {
      return saved;
    }
    return undefined;
  }

  setSpeechRate(sessionId: string, rate: SpeechRate): void {
    this.getMemory(sessionId).speechRate = rate;
  }

  getSpeechRate(sessionId = "default"): SpeechRate {
    return this.memory.get(sessionId)?.speechRate ?? "normal";
  }

  // --- Public helpers for notifications, screen reader, memory, search, news, summary, kid tutor, scam, prices, weather ---

  checkScam(message: string, language = "en-GH"): ScamCheckResult {
    return checkScamMessage(message, language);
  }

  logPriceQuote(
    sessionId: string,
    input: { crop: string; price: number; unit?: string; market?: string },
  ): PriceQuote {
    return this.prices.logQuote(sessionId, input);
  }

  listPriceQuotes(sessionId: string, crop?: string): PriceQuote[] {
    return this.prices.listQuotes(sessionId, crop);
  }

  getPriceTrend(sessionId: string, crop: string): PriceTrend | null {
    return this.prices.getTrend(sessionId, crop);
  }

  getKidProgress(sessionId = "default"): KidProgress {
    return this.kidProgress.get(sessionId);
  }

  answerKidQuiz(
    sessionId: string,
    topic: string,
    answer: string,
    language = "en-GH",
  ) {
    const graded = gradeKidQuizAnswer(topic, answer, language);
    const progress = this.kidProgress.recordQuizAttempt(sessionId, graded.correct);
    if (graded.correct) {
      this.pendingKidQuizTopic.delete(sessionId);
    }
    return { ...graded, progress };
  }

  async checkWeather(
    city?: string,
    sessionId = "default",
    language = "en-GH",
  ): Promise<WeatherForecast> {
    const savedLoc = this.liveMemory
      .listFacts(sessionId)
      .find((f) => f.key === "location")?.value;
    return fetchGhanaWeather(city || savedLoc || "Accra", language);
  }

  getNotifications(sessionId = "default", onlyUnread = false): AppNotification[] {
    return this.notifications.list(sessionId, onlyUnread);
  }

  pushNotification(
    sessionId: string,
    input: CreateNotificationInput,
  ): AppNotification {
    return this.notifications.push(sessionId, input);
  }

  acknowledgeNotification(
    sessionId: string,
    id: number,
    dismiss = false,
  ): AppNotification | null {
    return this.notifications.acknowledge(sessionId, id, dismiss);
  }

  readScreen(
    sessionId: string,
    input: ScreenSnapshotInput,
    language = "en-GH",
  ): ScreenAnalysis {
    const analysis = this.screenContext.setScreen(sessionId, input, language);
    if (analysis.requiresUserAction) {
      const reason =
        analysis.alertsAndErrors[0] ||
        `Missing required field: ${analysis.missingRequired[0]}`;
      this.notifications.push(sessionId, {
        title: `Action needed on ${analysis.title}`,
        body: reason,
        category: "screen",
        priority: "urgent",
        requiresAction: true,
        suggestedAction: analysis.interactiveActions[0] || "review_screen",
      });
    }
    this.liveMemory.recordTopic(sessionId, `screen:${analysis.screenName}`);
    return analysis;
  }

  getMemorySnapshot(sessionId = "default") {
    return {
      ...this.liveMemory.getSnapshot(sessionId),
      notes: this.notebook.listNotes(sessionId),
      ledger: this.notebook.listLedger(sessionId),
      prices: this.prices.listQuotes(sessionId).slice(-20),
      kidProgress: this.kidProgress.get(sessionId),
      latestScreen: this.screenContext.getLatest(sessionId)?.analysis ?? null,
    };
  }

  deepSearch(
    query: string,
    sessionId = "default",
    language = "en-GH",
  ): DeepSearchReport {
    return runDeepSearch(query, {
      language,
      memoryFacts: this.liveMemory.listFacts(sessionId),
      notes: this.notebook.listNotes(sessionId),
      ledger: this.notebook.listLedger(sessionId),
      screen: this.screenContext.getLatest(sessionId)?.analysis ?? null,
    });
  }

  summarize(
    text: string,
    mode: SummaryMode = "brief",
    maxPoints = 3,
  ): SummaryResult {
    return summarizeText(text, mode, maxPoints);
  }

  explainForKid(
    topicOrText: string,
    sessionId = "default",
    language = "en-GH",
  ): KidGuide & { ageBand: KidAgeBand; progress: KidProgress } {
    const savedAgeStr = this.liveMemory
      .listFacts(sessionId)
      .find((f) => f.key === "child_age")?.value;
    const savedAge = savedAgeStr ? Number.parseInt(savedAgeStr, 10) : undefined;
    const ageBand = detectKidAgeBand(topicOrText, savedAge);
    const guide = buildKidGuide(topicOrText, language);
    const progress = this.kidProgress.recordLesson(sessionId, guide.topic, ageBand);
    this.liveMemory.setKidContext(sessionId, guide.topic, 0);
    this.liveMemory.recordTopic(sessionId, `kid:${guide.topic}`);
    return { ...guide, ageBand, progress };
  }

  listKidTopics(): string[] {
    return listKidTopics();
  }

  async checkNews(options: {
    topic?: string;
    refresh?: boolean;
    sessionId?: string;
    language?: string;
    limit?: number;
  } = {}): Promise<NewsCheckResult> {
    const result = await fetchLatestNews(options);
    if (options.sessionId && result.articles.length > 0) {
      this.lastNewsBySession.set(options.sessionId, result.articles);
    }
    if (result.freshlyDetected.length > 0 && options.sessionId) {
      const top = result.freshlyDetected[0];
      this.notifications.push(options.sessionId, {
        title: `New headline: ${top.title.slice(0, 60)}`,
        body: `${top.source} — ${top.summary || top.title}`.slice(0, 260),
        category: "news",
        priority: "high",
        requiresAction: false,
        suggestedAction: "read_news",
      });
    }
    return result;
  }

  /**
   * Async entry point supporting live RSS news detection & live Open-Meteo
   * weather while keeping all local commands, reasoning, memory, and search sub-ms.
   */
  async respondAsync(
    userText: string,
    sessionId = "default",
    languageHint = "tw",
  ): Promise<AIActionResponse> {
    const cleaned = (userText || "").trim();
    const language = this.detectLanguage(cleaned, languageHint);
    const folded = normalizeText(cleaned, true);

    // Live weather / rain forecast check
    const asksWeather =
      /\b(?:weather|forecast|will it rain|rain today|temperature|humidity|wiem tebea|osu bɛtɔ|osu beto)\b/i.test(
        folded,
      ) && !/\b(?:water cycle|how rain happens|for a kid|explain)\b/i.test(folded);
    if (asksWeather) {
      const startedAt = performance.now();
      this.turnStartTimes.set(sessionId, startedAt);
      this.activeTurnQuery.set(sessionId, cleaned);
      this.activeTurnRecalled.set(sessionId, ["open_meteo_live"]);
      this.recordTurn(sessionId, "user", cleaned);

      const cityMatch = resolveGhanaCity(cleaned);
      const forecast = await this.checkWeather(cityMatch?.name, sessionId, language);
      return this.reply(sessionId, forecast.spokenSummary, language, "weather_live", null, {
        online: forecast.online,
        cached: forecast.cached,
        city: forecast.city,
        temperature_c: forecast.temperatureC,
        humidity_percent: forecast.humidityPercent,
        rain_chance: forecast.rainChanceNextDay,
        advisories: forecast.advisories,
      });
    }

    const asksNews =
      /\b(?:latest news|breaking news|any news|news today|check news|todays news|today's news|news about|news on|kaseebo|kaseɛbɔ|headlines?)\b/i.test(
        folded,
      ) && !/\b(?:summarize|summary)\b/i.test(folded);

    if (asksNews) {
      const startedAt = performance.now();
      this.turnStartTimes.set(sessionId, startedAt);
      this.activeTurnQuery.set(sessionId, cleaned);
      this.activeTurnRecalled.set(sessionId, ["live_rss_feeds"]);
      this.recordTurn(sessionId, "user", cleaned);

      const topicMatch = cleaned.match(
        /\b(?:news|headlines?)\s+(?:about|on|for|in)\s+(.+?)[?.!]*$/i,
      );
      const topic = topicMatch ? topicMatch[1].trim() : undefined;
      const refresh = /\b(?:fresh|refresh|latest|breaking|now|update)\b/i.test(folded);
      const news = await this.checkNews({
        topic,
        refresh,
        sessionId,
        language,
        limit: 5,
      });
      return this.reply(sessionId, news.spokenSummary, language, "latest_news", null, {
        online: news.online,
        cached: news.cached,
        new_count: news.newCount,
        sources_checked: news.sourcesChecked,
        articles: news.articles,
      });
    }

    return this.respond(userText, sessionId, languageHint);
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
    const unitLabel = flow.unit || "units";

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
          ? `Merebue baabi a wobɛtɔn wo ${flow.crop}. Nkotokuo anaa adaka sɛn na wowɔ?`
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
        ? `Yoo, ${flow.crop} ${unitLabel} ${flow.quantity}. Sika sɛn na wopɛ sɛ wotɔn baako?`
        : `Okay, ${flow.quantity} ${unitLabel} of ${flow.crop}. How many cedis do you want for each ${unitLabel.replace(/s$/, "")}?`;
      return this.reply(
        sessionId,
        replyText,
        language,
        isInitial ? "sell_produce" : "sell_produce_flow",
        "sell",
        { crop: flow.crop, quantity: flow.quantity, unit: unitLabel },
        true,
      );
    }

    if (!flow.location) {
      flow.step = "ask_location";
      const replyText = isTwi
        ? `Yoo, cedis ${formatCurrency(flow.price)} ma ${flow.crop} baako. Hefa (town anaa village bɛn) na nnɔbae no wɔ?`
        : `Thank you. Where is the ${flow.crop} located for pickup?`;
      return this.reply(
        sessionId,
        replyText,
        language,
        "sell_produce_flow",
        "sell",
        {
          crop: flow.crop,
          quantity: flow.quantity,
          price: flow.price,
          unit: unitLabel,
        },
        true,
      );
    }

    if (!flow.availability) {
      flow.step = "ask_availability";
      const replyText = isTwi
        ? `Yoo, ${flow.location}. Bere bɛn na ${flow.crop} no bɛyɛ krado (seesei, ɔkyena, anaa dapɛn a ɛbɛba)?`
        : `Got it, ${flow.location}. When will the ${flow.crop} be available, for example now, tomorrow, or next week?`;
      return this.reply(
        sessionId,
        replyText,
        language,
        "sell_produce_flow",
        "sell",
        {
          crop: flow.crop,
          quantity: flow.quantity,
          price: flow.price,
          unit: unitLabel,
          location: flow.location,
        },
        true,
      );
    }

    flow.step = "confirm_listing";
    const priceStr = formatCurrency(flow.price);
    const replyText = isTwi
      ? `Ma me nconfirm: ${flow.crop} ${unitLabel} ${flow.quantity}, baako yɛ cedis ${priceStr}, wɔ ${flow.location}, na ɛbɛyɛ krado ${flow.availability}. Wopɛ sɛ mepublish? Ka aane (yes) anaa daabi (no), anaa ka change details.`
      : `Let me confirm: ${flow.quantity} ${unitLabel} of ${flow.crop} at ${priceStr} cedis each, located in ${flow.location}, available ${flow.availability}. Should I publish it? Say yes (aane), no (daabi), or tell me what to change.`;
    return this.reply(
      sessionId,
      replyText,
      language,
      "sell_produce_confirmation",
      "sell",
      {
        crop: flow.crop,
        quantity: flow.quantity,
        price: flow.price,
        unit: unitLabel,
        location: flow.location,
        availability: flow.availability,
      },
      true,
    );
  }

  /**
   * Detect explicit mid-flow edits such as "change price to 60",
   * "make it 30 bags", "change location to Kumasi", or "sɛsa boɔ no yɛ 60".
   * Also supports edit-request questions without a new value yet
   * ("can I change the price?"), returning the field to re-prompt.
   */
  private detectPendingEditQuestion(
    cleaned: string,
  ): "price" | "quantity" | "crop" | "location" | "availability" | "any" | null {
    const folded = normalizeText(cleaned, true);
    if (
      !/\b(?:change|update|edit|correct|fix|modify|sesa)\b/i.test(folded)
    ) {
      return null;
    }
    if (/\b(?:price|cost|cedis?|boo|sika)\b/i.test(folded)) return "price";
    if (/\b(?:qty|quantity|amount|how many|bags?|crates?|sacks?|baskets?|boxes?|units?|nkotokuo|adaka)\b/i.test(folded)) {
      return "quantity";
    }
    if (/\b(?:location|where|town|village|place|pickup)\b/i.test(folded)) {
      return "location";
    }
    if (/\b(?:when|date|availability|available|time|ready)\b/i.test(folded)) {
      return "availability";
    }
    if (/\b(?:crop|produce|item)\b/i.test(folded)) return "crop";
    if (/\b(?:details?|something|it|this|draft)\b/i.test(folded)) return "any";
    return null;
  }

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
    if (extracted.unit) {
      flow.unit = extracted.unit;
      updated = true;
    }

    const explicitPriceEdit =
      /\b(?:price|cost|cedis?|boo|sika)\b/i.test(folded);
    const explicitQtyEdit =
      /\b(?:qty|quantity|amount|bags?|crates?|sacks?|baskets?|boxes?|units?|nkotokuo|adaka)\b/i.test(
        folded,
      );
    const explicitLocEdit =
      /\b(?:location|place|town|village|pickup)\b/i.test(folded);
    const explicitDateEdit =
      /\b(?:date|availability|available|ready|when)\b/i.test(folded);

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
    } else if (!explicitLocEdit && !explicitDateEdit) {
      if (extracted.quantity !== undefined && extracted.quantity > 0) {
        flow.quantity = extracted.quantity;
        updated = true;
      }
      if (extracted.price !== undefined && extracted.price > 0) {
        flow.price = extracted.price;
        updated = true;
      }
    }

    if (explicitLocEdit || (!explicitPriceEdit && !explicitQtyEdit && !explicitDateEdit)) {
      const loc = extractProduceLocation(cleaned);
      if (loc && (explicitLocEdit || !extracted.crop)) {
        flow.location = loc;
        updated = true;
      }
    }

    if (explicitDateEdit) {
      const avail = extractAvailability(cleaned);
      if (avail) {
        flow.availability = avail;
        updated = true;
      }
    }

    return updated;
  }

  private advanceTransportFlow(
    sessionId: string,
    tf: PendingTransportFlow,
    language: string,
    isInitial = false,
  ): AIActionResponse {
    const isTwi = language === "tw";
    tf.language = language;
    const multiNote = tf.multiFarm
      ? isTwi
        ? " (multi-farm pickup)"
        : " for multi-farm pickup coordination"
      : "";

    if (!tf.pickupLocation) {
      tf.step = "ask_pickup";
      return this.reply(
        sessionId,
        isTwi
          ? `Yoo, mereboa wo ahwehwɛ transport${multiNote}. Hefa na wɔbɛfa nnɔbae no?`
          : `I can help arrange transportation${multiNote}. Where should the produce be picked up from?`,
        language,
        isInitial ? "find_transport" : "transport_flow",
        "transport",
        { multi_farm: Boolean(tf.multiFarm), ...(tf.crop ? { crop: tf.crop } : {}) },
        true,
      );
    }

    if (!tf.deliveryLocation) {
      tf.step = "ask_delivery";
      return this.reply(
        sessionId,
        isTwi
          ? `Yoo, pickup wɔ ${tf.pickupLocation}. Hefa na wɔbɛkɔ (delivery location)?`
          : `Got it, pickup from ${tf.pickupLocation}. Where is the delivery location?`,
        language,
        "transport_flow",
        "transport",
        { pickup_location: tf.pickupLocation },
        true,
      );
    }

    if (tf.quantity === undefined || tf.quantity <= 0) {
      tf.step = "ask_quantity";
      return this.reply(
        sessionId,
        isTwi
          ? `Yoo, firi ${tf.pickupLocation} kɔ ${tf.deliveryLocation}. Nkotokuo anaa adaka sɛn na wɔbɛfa?`
          : `Okay, from ${tf.pickupLocation} to ${tf.deliveryLocation}. How many bags or crates need to be transported?`,
        language,
        "transport_flow",
        "transport",
        { pickup_location: tf.pickupLocation, delivery_location: tf.deliveryLocation },
        true,
      );
    }

    if (!tf.vehicleType) {
      tf.step = "ask_vehicle";
      return this.reply(
        sessionId,
        isTwi
          ? `Yoo, ${tf.quantity} ${tf.unit || "units"}. Lɔre bɛn na wohia (truck, KIA truck, pickup, van, aboboyaa, anaa okada)?`
          : `Got it, ${tf.quantity} ${tf.unit || "units"}. What vehicle or carrying capacity do you need, for example okada, aboboyaa, pickup, KIA truck, or cargo truck?`,
        language,
        "transport_flow",
        "transport",
        {
          pickup_location: tf.pickupLocation,
          delivery_location: tf.deliveryLocation,
          quantity: tf.quantity,
        },
        true,
      );
    }

    if (!tf.collectionDate) {
      tf.step = "ask_date";
      return this.reply(
        sessionId,
        isTwi
          ? `Yoo, ${tf.vehicleType}. Da bɛn na wopɛ sɛ wɔba fa nnɔbae no?`
          : `Okay, a ${tf.vehicleType}. What is your preferred collection date?`,
        language,
        "transport_flow",
        "transport",
        {
          pickup_location: tf.pickupLocation,
          delivery_location: tf.deliveryLocation,
          quantity: tf.quantity,
          vehicle_type: tf.vehicleType,
        },
        true,
      );
    }

    if (tf.loadingNotes === undefined) {
      tf.step = "ask_loading";
      return this.reply(
        sessionId,
        isTwi
          ? "Wowɔ loading requirements titiriw bi (te sɛ loaders anaa tarpaulin), anaa ka sɛ 'none'?"
          : "Do you have any special loading requirements, such as extra loaders or a tarpaulin? Say none if not.",
        language,
        "transport_flow",
        "transport",
        {
          pickup_location: tf.pickupLocation,
          delivery_location: tf.deliveryLocation,
          quantity: tf.quantity,
          vehicle_type: tf.vehicleType,
          collection_date: tf.collectionDate,
        },
        true,
      );
    }

    tf.step = "confirm_transport";
    const summarySlots = {
      pickup_location: tf.pickupLocation,
      delivery_location: tf.deliveryLocation,
      quantity: tf.quantity,
      unit: tf.unit || "units",
      vehicle_type: tf.vehicleType,
      collection_date: tf.collectionDate,
      loading_notes: tf.loadingNotes || "none",
      multi_farm: Boolean(tf.multiFarm),
      ...(tf.crop ? { crop: tf.crop } : {}),
    };
    const replyText = isTwi
      ? `Ma me nconfirm transport request: firi ${tf.pickupLocation} kɔ ${tf.deliveryLocation}, ${tf.quantity} ${tf.unit || "units"}, ${tf.vehicleType}, da: ${tf.collectionDate}, loading: ${tf.loadingNotes || "none"}${multiNote}. Menhwehwɛ registered transporters seesei? Ka aane anaa daabi.`
      : `Let me confirm your transport request: ${tf.quantity} ${tf.unit || "units"} from ${tf.pickupLocation} to ${tf.deliveryLocation}, using a ${tf.vehicleType}, collection ${tf.collectionDate}, loading notes: ${tf.loadingNotes || "none"}${multiNote}. Should I search registered GHarvest transporters now?`;
    return this.reply(
      sessionId,
      replyText,
      language,
      "transport_confirmation",
      "transport",
      summarySlots,
      true,
    );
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

    this.turnStartTimes.set(sessionId, performance.now());
    this.activeTurnQuery.set(sessionId, cleaned);
    this.recordTurn(sessionId, "user", cleaned);
    const lower = cleaned.toLowerCase();
    const folded = normalizeText(cleaned, true);
    const tokens = tokenize(cleaned, true);
    const mem = this.getMemory(sessionId);

    // Passive live-memory learning (name, location, farm size, main crops, child's age)
    const passiveFacts = this.liveMemory.passiveLearn(sessionId, cleaned);
    const recalledHints: string[] = this.liveMemory
      .searchFacts(sessionId, cleaned)
      .slice(0, 3)
      .map((f) => `${f.key}=${f.value}`);
    if (passiveFacts.length > 0) {
      recalledHints.push(...passiveFacts.map((f) => `learned:${f.key}=${f.value}`));
    }
    this.activeTurnRecalled.set(sessionId, recalledHints);

    // 1. Standalone cancel / reset (never hijacks "how to stop pests" or "don't stop")
    if (this.isStandaloneCancel(cleaned)) {
      this.pendingFlow.delete(sessionId);
      this.pendingTransportFlow.delete(sessionId);
      this.pendingDiagnosis.delete(sessionId);
      this.pendingClarification.delete(sessionId);
      const replyText = isTwi
        ? "Yoo, magyae. Ka biribi foforɔ a wopɛ."
        : "Okay, cancelled. Tell me what you want to do next.";
      return this.reply(sessionId, replyText, language, "cancel");
    }

    // 1a. Slower speech / normal speed voice accessibility toggle
    const rateToggle = detectSpeechRateToggle(cleaned);
    if (rateToggle) {
      mem.speechRate = rateToggle;
      const msg =
        rateToggle === "slow"
          ? isTwi
            ? "Yoo. Mɛkasa brɛoo na emu ada hɔ. San ka sɛ 'repeat that' bere biara sɛ wohia."
            : "Okay. I will speak more slowly and break sentences clearly. Say repeat that anytime you want to hear something again."
          : isTwi
            ? "Yoo. Seesei mɛkasa normal speed."
            : "Okay. I am back to normal speaking speed.";
      return this.reply(sessionId, msg, language, "speech_rate", null, {
        speech_rate: rateToggle,
      });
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

    // 1c. Follow-up refinement for vague yellow-leaves diagnostic question
    const pendingDiag = this.pendingDiagnosis.get(sessionId);
    if (pendingDiag) {
      const pos = extractLeafPosition(cleaned);
      if (pos) {
        this.pendingDiagnosis.delete(sessionId);
        const replyText = buildYellowLeafFollowupReply(
          pendingDiag.crop,
          pos,
          pendingDiag.language || language,
        );
        return this.reply(
          sessionId,
          replyText,
          pendingDiag.language || language,
          "diagnosis_followup",
          null,
          {
            crop: pendingDiag.crop,
            leaf_position: pos,
            info_type: "agricultural_guidance_with_caution",
            recommend_extension_officer: true,
          },
        );
      }
      // If user pivots to a different request, clear stale diagnosis state
      this.pendingDiagnosis.delete(sessionId);
    }

    // 1d. Active guided transport & multi-farm logistics flow
    const tFlow = this.pendingTransportFlow.get(sessionId);
    if (tFlow) {
      language = this.detectLanguage(cleaned, tFlow.language || language);
      isTwi = language === "tw";

      if (tFlow.step === "confirm_transport") {
        const decision = this.confirmationChoice(cleaned);
        const tSlots = {
          pickup_location: tFlow.pickupLocation,
          delivery_location: tFlow.deliveryLocation,
          quantity: tFlow.quantity,
          unit: tFlow.unit || "units",
          vehicle_type: tFlow.vehicleType,
          collection_date: tFlow.collectionDate,
          loading_notes: tFlow.loadingNotes || "none",
          multi_farm: Boolean(tFlow.multiFarm),
        };
        if (decision === null) {
          return this.reply(
            sessionId,
            isTwi
              ? "Mesrɛ wo ka aane sɛ menhwehwɛ transporters, anaa daabi sɛ meyi."
              : "Please say yes to search registered transporters, or no to cancel.",
            language,
            "transport_confirmation",
            "transport",
            tSlots,
            true,
          );
        }
        this.pendingTransportFlow.delete(sessionId);
        if (!decision) {
          return this.reply(
            sessionId,
            isTwi
              ? "Yoo, magyae transport request no. Wɔammook lɔre biara."
              : "Okay, transport request cancelled. No vehicle was booked.",
            language,
            "cancel",
            "transport",
            tSlots,
          );
        }
        const searchRes = this.platformAdapter.searchTransporters
          ? this.platformAdapter.searchTransporters({
              pickupLocation: tFlow.pickupLocation,
              deliveryLocation: tFlow.deliveryLocation,
              quantity: tFlow.quantity,
              vehicleType: tFlow.vehicleType,
            })
          : { status: "unavailable" as const, records: [] };
        if (searchRes.status === "ok" && searchRes.records.length > 0) {
          const list = searchRes.records
            .slice(0, 3)
            .map((r) => `${r.name} (${r.vehicleType}, ${r.location}${r.capacity ? `, ${r.capacity}` : ""})`)
            .join("; ");
          return this.reply(
            sessionId,
            isTwi
              ? `Mihuu transporters yi wɔ GHarvest: ${list}. Mfa sɛ wɔabook lɔre kɔsi sɛ booking confirmation bɛba.`
              : `I found these registered transporters on GHarvest: ${list}. No vehicle is booked yet until you confirm directly with the transporter.`,
            language,
            "find_transport",
            "transport",
            { ...tSlots, transporters: searchRes.records, booked: false },
          );
        }
        if (searchRes.status === "ok") {
          return this.reply(
            sessionId,
            isTwi
              ? "Mennnya transporter biara a ɛfata wɔ GHarvest seesei. Wɔammook lɔre biara."
              : "No matching registered transporters were found on GHarvest right now. No vehicle has been booked.",
            language,
            "transport_unavailable",
            "transport",
            { ...tSlots, transporters: [], booked: false },
          );
        }
        return this.reply(
          sessionId,
          isTwi
            ? "Wo transport details nyɛ krado, nanso GHarvest transporter registry nni connection seesei. Wɔammook lɔre biara. Mɛbue Transport screen ama wo."
            : "Your transport request details are ready, but the GHarvest transport provider registry is not connected yet. No vehicle has been booked. I am keeping your details and opening Transport for you.",
          language,
          "transport_unavailable",
          "transport",
          { ...tSlots, source: "unavailable", booked: false },
        );
      }

      if (tFlow.step === "ask_pickup") {
        const loc = extractProduceLocation(cleaned) || cleaned;
        tFlow.pickupLocation = loc;
        return this.advanceTransportFlow(sessionId, tFlow, language, false);
      }
      if (tFlow.step === "ask_delivery") {
        const loc = extractProduceLocation(cleaned) || cleaned;
        tFlow.deliveryLocation = loc;
        return this.advanceTransportFlow(sessionId, tFlow, language, false);
      }
      if (tFlow.step === "ask_quantity") {
        const qty = extractPrimaryNumber(cleaned);
        if (qty === null || !Number.isInteger(qty) || qty <= 0) {
          return this.reply(
            sessionId,
            isTwi
              ? "Mesrɛ wo ka nkotokuo anaa adaka dodow, te sɛ 40."
              : "Please say a whole number of bags or crates, like 40.",
            language,
            "transport_flow",
            "transport",
            {},
            true,
          );
        }
        tFlow.quantity = qty;
        const unit = extractUnit(cleaned);
        if (unit) tFlow.unit = unit;
        return this.advanceTransportFlow(sessionId, tFlow, language, false);
      }
      if (tFlow.step === "ask_vehicle") {
        const extracted = extractTransportSlots(cleaned);
        tFlow.vehicleType = extracted.vehicleType || cleaned;
        return this.advanceTransportFlow(sessionId, tFlow, language, false);
      }
      if (tFlow.step === "ask_date") {
        tFlow.collectionDate = extractAvailability(cleaned) || cleaned;
        return this.advanceTransportFlow(sessionId, tFlow, language, false);
      }
      if (tFlow.step === "ask_loading") {
        tFlow.loadingNotes = /\b(?:none|no|nothing|skip|daabi|hwee)\b/i.test(folded)
          ? "none"
          : cleaned.slice(0, 120);
        return this.advanceTransportFlow(sessionId, tFlow, language, false);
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

      // Allow mid-flow slot edits ("change price to 60", "actually 30 bags", "change location to Kumasi")
      if (this.tryEditPendingFlow(flow, cleaned)) {
        return this.advanceSellFlow(sessionId, flow, language, false);
      }

      // Allow edit-request questions without a value yet ("Can I change the price?")
      const editField = this.detectPendingEditQuestion(cleaned);
      if (editField) {
        if (editField === "price") {
          flow.step = "ask_price";
          return this.reply(
            sessionId,
            isTwi
              ? `Aane! Boɔ foforɔ bɛn na wopɛ ma ${flow.crop || "nnɔbae"} baako?`
              : `Yes, of course! What new asking price in cedis would you like per ${(flow.unit || "unit").replace(/s$/, "")} for your ${flow.crop || "produce"}?`,
            language,
            "sell_produce_flow",
            "sell",
            { crop: flow.crop, quantity: flow.quantity, unit: flow.unit, location: flow.location },
            true,
          );
        }
        if (editField === "quantity") {
          flow.step = "ask_quantity";
          return this.reply(
            sessionId,
            isTwi
              ? `Aane! Nkotokuo anaa adaka sɛn na wopɛ sɛ wotɔn?`
              : `Yes! What new quantity of ${flow.crop || "produce"} do you have?`,
            language,
            "sell_produce_flow",
            "sell",
            { crop: flow.crop, price: flow.price, unit: flow.unit, location: flow.location },
            true,
          );
        }
        if (editField === "location") {
          flow.step = "ask_location";
          return this.reply(
            sessionId,
            isTwi
              ? "Aane! Hefa (location foforɔ) na nnɔbae no wɔ?"
              : "Yes! What is the new pickup location?",
            language,
            "sell_produce_flow",
            "sell",
            { crop: flow.crop, quantity: flow.quantity, price: flow.price },
            true,
          );
        }
        if (editField === "availability") {
          flow.step = "ask_availability";
          return this.reply(
            sessionId,
            isTwi
              ? "Aane! Bere bɛn na nnɔbae no bɛyɛ krado?"
              : "Yes! When will the produce be available?",
            language,
            "sell_produce_flow",
            "sell",
            { crop: flow.crop, quantity: flow.quantity, price: flow.price, location: flow.location },
            true,
          );
        }
        if (editField === "crop") {
          flow.step = "ask_crop";
          return this.reply(
            sessionId,
            isTwi
              ? "Aane! Nnɔbae foforɔ bɛn na wopɛ sɛ wotɔn?"
              : "Yes! Which crop would you like to sell instead?",
            language,
            "sell_produce_flow",
            "sell",
            {},
            true,
          );
        }
        return this.reply(
          sessionId,
          isTwi
            ? "Aane! Dɛn na wopɛ sɛ wosesa — crop, quantity, price, location, anaa availability?"
            : "Yes! What would you like to change — crop, quantity, price, location, or availability?",
          language,
          "sell_produce_flow",
          "sell",
          {
            crop: flow.crop,
            quantity: flow.quantity,
            price: flow.price,
            unit: flow.unit,
            location: flow.location,
            availability: flow.availability,
          },
          true,
        );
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
        const toolArgs = {
          crop: flow.crop!,
          quantity: flow.quantity!,
          price: flow.price!,
        };
        const slots = {
          crop: flow.crop,
          quantity: flow.quantity,
          price: flow.price,
          unit: flow.unit || "units",
          location: flow.location,
          availability: flow.availability,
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
            ? "Mesrɛ wo, ka sɛ aane sɛ wopɛ sɛ mepublish listing no, anaa daabi, anaa ka nea wopɛ sɛ wosesa."
            : "Please say yes to publish this listing, no to cancel, or tell me which detail to change.";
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
          mem.lastSellDraft = {
            language: flow.language,
            crop: flow.crop,
            quantity: flow.quantity,
            price: flow.price,
            unit: flow.unit,
            location: flow.location,
            availability: flow.availability,
          };
          this.pendingFlow.delete(sessionId);
          const replyText = isTwi
            ? "Yoo, merempublish. Wɔamfa listing biara anto gua."
            : "Okay, I will not publish it. No listing was created. You can resume this draft anytime.";
          return this.reply(
            sessionId,
            replyText,
            language,
            "sell_produce_cancelled",
            "sell",
            slots,
          );
        }

        // Keep draft snapshot so follow-ups like "Can I change the price?" work seamlessly
        mem.lastSellDraft = {
          language: flow.language,
          crop: flow.crop,
          quantity: flow.quantity,
          price: flow.price,
          unit: flow.unit,
          location: flow.location,
          availability: flow.availability,
        };
        const result = this.executeToolCall({
          name: "publish_produce_listing",
          arguments: toolArgs,
          confirmedByUser: true,
        });
        this.pendingFlow.delete(sessionId);
        if (result.status === "succeeded") {
          const replyText = isTwi
            ? `Yoo, wɔatɔn ${flow.quantity} ${flow.unit || "units"} ${flow.crop} wɔ ${flow.location || "GHarvest"} ato gua.`
            : `Your listing for ${flow.quantity} ${flow.unit || "units"} of ${flow.crop} at ${formatCurrency(flow.price!)} cedis each (${flow.location || "GHarvest"}, available ${flow.availability || "now"}) has been published.`;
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
          ? "GHarvest gua no nni connection seesei, enti wɔamfa listing no anto gua. Makora wo draft."
          : "I could not publish the listing because the GHarvest marketplace is not connected. Nothing was published, and I saved your draft if you want to edit or try later.";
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
        const unit = extracted.unit || extractUnit(cleaned);
        if (unit) flow.unit = unit;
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
            { crop: flow.crop, quantity: flow.quantity, unit: flow.unit },
            true,
          );
        }
        flow.price = price;
        const loc = extractProduceLocation(cleaned);
        if (loc) flow.location = loc;
        return this.advanceSellFlow(sessionId, flow, language, false);
      }

      if (flow.step === "ask_location") {
        const loc = extractProduceLocation(cleaned) || cleaned.replace(/[.,!]+$/, "").trim();
        if (!loc || loc.length < 2) {
          return this.reply(
            sessionId,
            isTwi
              ? "Mesrɛ wo ka kurow anaa akuraa a nnɔbae no wɔ, te sɛ Nsawam anaa Kumasi."
              : "Please tell me the town or village where the produce is located, for example Nsawam or Kumasi.",
            language,
            "sell_produce_flow",
            "sell",
            { crop: flow.crop, quantity: flow.quantity, price: flow.price },
            true,
          );
        }
        flow.location = loc;
        const avail = extractAvailability(cleaned);
        if (avail) flow.availability = avail;
        return this.advanceSellFlow(sessionId, flow, language, false);
      }

      if (flow.step === "ask_availability") {
        const avail = extractAvailability(cleaned) || cleaned.replace(/[.,!]+$/, "").trim();
        flow.availability = avail;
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

    // 3a. User role recognition (farmer, buyer, transporter, stakeholder)
    const detectedRole = detectUserRole(cleaned);
    if (detectedRole) {
      this.setUserRole(sessionId, detectedRole);
      const roleLabel = getRoleLabel(detectedRole, language);
      const nextSteps = getRoleNextStepGuidance(detectedRole, language);
      return this.reply(
        sessionId,
        isTwi
          ? `Akwaaba! Makae sɛ woyɛ ${roleLabel}. ${nextSteps}`
          : `Welcome! I have saved your role as ${roleLabel}. ${nextSteps}`,
        language,
        "role_set",
        null,
        { user_role: detectedRole },
      );
    }

    // 3b. Local persistent farm notebook (reminders/tasks) & expense/sale ledger
    const notebookResult = this.notebook.tryHandle(sessionId, cleaned, language);
    if (notebookResult) {
      if (notebookResult.intent !== "notes_list" && notebookResult.intent !== "ledger_summary") {
        this.notebook.notifyChanged();
      }
      return this.reply(
        sessionId,
        notebookResult.reply,
        language,
        notebookResult.intent,
        null,
        notebookResult.slots,
      );
    }

    // 3b0. Scam / phishing SMS & MoMo message checker
    const scamMatch = cleaned.match(
      /^(?:please\s+)?(?:is this (?:a )?scam|scam check|check (?:this )?(?:message|sms|text|alert) for scam|fraud check)[:\s]+(.+)$/is,
    );
    if (scamMatch) {
      const report = this.checkScam(scamMatch[1].trim(), language);
      return this.reply(sessionId, report.spokenSummary, language, "scam_check", null, {
        risk_level: report.riskLevel,
        score: report.score,
        red_flags: report.redFlags,
        safe_actions: report.safeActions,
      });
    }

    // 3b1. Personal buyer price log & trend tracker
    const priceResult = this.prices.tryHandleCommand(sessionId, cleaned, language);
    if (priceResult) {
      return this.reply(
        sessionId,
        priceResult.reply,
        language,
        priceResult.intent,
        null,
        priceResult.slots,
      );
    }

    // 3b1b. Cross-tool follow-up chaining ("turn that into a reminder", "summarize article 2", "explain article 1 for a kid")
    if (
      /^(?:turn|save|add)\s+(?:that|this|it|last reply)\s+(?:into|as)\s+(?:a\s+)?(?:reminder|note|alert)[!.]*$/i.test(
        folded,
      )
    ) {
      const lastText = mem.lastAssistantReply;
      if (lastText) {
        const note = this.notifications.push(sessionId, {
          title: lastText.slice(0, 60),
          body: lastText.slice(0, 380),
          category: "reminder",
          priority: "high",
          requiresAction: /\balert\b/i.test(folded),
          suggestedAction: "review",
        });
        return this.reply(
          sessionId,
          isTwi
            ? `Awie! Makora ne akyi reply no sɛ ${note.category}: "${note.title}".`
            : `Done! I saved the last reply as an ${note.category}: "${note.title}".`,
          language,
          "notifications_add",
          null,
          { notification: note },
        );
      }
    }

    const articleChainMatch = folded.match(
      /^(?:summari[sz]e|explain|simplify)\s+(?:the\s+)?(?:(first|second|third|1st|2nd|3rd)|(?:article|headline|news|story)\s+(?:#)?(\d+))(?:\s+(?:for\s+a\s+kid|simply|in\s+simple\s+words))?$/i,
    );
    if (articleChainMatch) {
      const ordMap: Record<string, number> = {
        first: 1,
        "1st": 1,
        second: 2,
        "2nd": 2,
        third: 3,
        "3rd": 3,
      };
      const idx =
        (articleChainMatch[1]
          ? ordMap[articleChainMatch[1].toLowerCase()]
          : Number.parseInt(articleChainMatch[2], 10)) - 1;
      const articles = this.lastNewsBySession.get(sessionId) ?? getCachedNews();
      const target = articles[idx];
      if (!target) {
        return this.reply(
          sessionId,
          isTwi
            ? "Mennhu saa news article no. Bisa 'latest news' kan."
            : "I do not have that article cached yet. Ask for 'latest news' first.",
          language,
          "latest_news",
        );
      }
      const source = `${target.title}. ${target.summary || ""}`.trim();
      const wantsKid = /\b(?:kid|simply|simple|explain)\b/i.test(folded);
      if (wantsKid) {
        const guide = this.explainForKid(source, sessionId, language);
        return this.reply(sessionId, guide.spokenText, language, "kid_explain", null, {
          topic: target.title,
          article: target,
          steps: isTwi ? guide.stepsTw : guide.stepsEn,
        });
      }
      const summary = this.summarize(source, "brief", 3);
      return this.reply(sessionId, summary.summary, language, "summarize", null, {
        article: target,
        key_points: summary.keyPoints,
      });
    }

    // 3b1c. Kid progress check & live adaptive quiz answer grading
    if (
      /\b(?:kid progress|my stars|learning progress|how many stars|quiz score)\b/i.test(
        folded,
      )
    ) {
      const p = this.kidProgress.get(sessionId);
      return this.reply(
        sessionId,
        isTwi
          ? `Wo mmofra adesua progress: stars ${p.stars}, topics ${p.completedTopics.length}, quiz correct ${p.quizzesCorrect}/${p.quizzesAttempted}, streak ${p.streak} (age tier ${p.ageBand}).`
          : `Kid learning progress: ${p.stars} stars, ${p.completedTopics.length} topic(s) learned, ${p.quizzesCorrect} of ${p.quizzesAttempted} quiz answers right, current streak ${p.streak} (age tier ${p.ageBand}).`,
        language,
        "kid_progress",
        null,
        { progress: p },
      );
    }

    const activeQuizTopic = this.pendingKidQuizTopic.get(sessionId);
    if (
      activeQuizTopic &&
      !/^(?:show answer|skip|cancel|stop|gyae|next step|example|quiz me|what|how|open|sell|market)\b/i.test(
        folded,
      ) &&
      cleaned.length <= 120
    ) {
      const graded = this.answerKidQuiz(sessionId, activeQuizTopic, cleaned, language);
      return this.reply(
        sessionId,
        graded.feedback,
        language,
        "kid_progress",
        null,
        {
          topic: activeQuizTopic,
          correct: graded.correct,
          expected_answer: graded.expectedAnswer,
          hint: graded.hint,
          progress: graded.progress,
        },
        !graded.correct,
      );
    }

    // 3b2. Notifications & action-required alerts
    const notifResult = this.notifications.tryHandleCommand(sessionId, cleaned, language);
    if (notifResult) {
      return this.reply(
        sessionId,
        notifResult.reply,
        language,
        notifResult.intent,
        null,
        notifResult.slots,
      );
    }

    // 3b3. Screen reader & context queries
    const screenResult = this.screenContext.tryHandleQuery(sessionId, cleaned, language);
    if (screenResult) {
      return this.reply(
        sessionId,
        screenResult.reply,
        language,
        screenResult.intent,
        null,
        screenResult.slots,
      );
    }

    // 3b4. Live working memory & reasoning trace commands
    const memResult = this.liveMemory.tryHandleCommand(sessionId, cleaned, language);
    if (memResult) {
      return this.reply(
        sessionId,
        memResult.reply,
        language,
        memResult.intent,
        null,
        memResult.slots,
      );
    }

    // 3b5. Kid-friendly step-by-step explainer & follow-ups
    if (isKidExplainRequest(cleaned)) {
      const guide = this.explainForKid(cleaned, sessionId, language);
      return this.reply(sessionId, guide.spokenText, language, "kid_explain", null, {
        topic: guide.topic,
        steps: language === "tw" ? guide.stepsTw : guide.stepsEn,
        analogy: language === "tw" ? guide.analogyTw : guide.analogyEn,
        example: language === "tw" ? guide.exampleTw : guide.exampleEn,
        quiz_question: guide.quizQuestionEn,
        quiz_answer: guide.quizAnswerEn,
      });
    }
    const kidCtx = this.liveMemory.getKidContext(sessionId);
    if (
      kidCtx.topic &&
      /^(?:quiz me|test me|give (?:me )?an? example|show answer|another step|next step)[!.,?]*$/i.test(
        folded,
      )
    ) {
      const guide = buildKidGuide(kidCtx.topic, language);
      if (/quiz|test/i.test(folded)) {
        this.pendingKidQuizTopic.set(sessionId, guide.topic);
        return this.reply(
          sessionId,
          `Quick quiz on ${guide.topic}: ${guide.quizQuestionEn}`,
          language,
          "kid_explain",
          null,
          { topic: guide.topic, quiz_question: guide.quizQuestionEn, quiz_answer: guide.quizAnswerEn },
          true,
        );
      }
      if (/answer/i.test(folded)) {
        this.pendingKidQuizTopic.delete(sessionId);
        return this.reply(
          sessionId,
          `Answer for ${guide.topic}: ${guide.quizAnswerEn}`,
          language,
          "kid_explain",
          null,
          { topic: guide.topic },
        );
      }
      if (/example/i.test(folded)) {
        return this.reply(
          sessionId,
          isTwi ? guide.exampleTw : guide.exampleEn,
          language,
          "kid_explain",
          null,
          { topic: guide.topic },
        );
      }
      const steps = isTwi ? guide.stepsTw : guide.stepsEn;
      const nextStep = Math.min(kidCtx.step + 1, steps.length - 1);
      this.liveMemory.setKidContext(sessionId, kidCtx.topic, nextStep);
      return this.reply(sessionId, steps[nextStep], language, "kid_explain", null, {
        topic: guide.topic,
        step_index: nextStep + 1,
        total_steps: steps.length,
      });
    }

    // 3b6. Smart summarizer (pasted text, latest screen, or cached news)
    const sumMatch = cleaned.match(
      /^(?:please\s+)?(?:summari[sz]e|tldr|tl;dr|give (?:me )?a summary(?: of)?|summary of)[:\s]+(.+)$/is,
    );
    if (sumMatch) {
      const target = sumMatch[1].trim();
      const targetFolded = normalizeText(target, true);
      const kidMode = /\b(?:kid|child|simple|easy|mmofra)\b/i.test(targetFolded);
      const mode: SummaryMode = kidMode
        ? "kid"
        : /\b(?:bullet|points|list)\b/i.test(folded)
          ? "bullets"
          : "brief";

      let sourceText = target;
      if (/^(?:this |my |the )?screen\b/i.test(targetFolded)) {
        const sc = this.screenContext.getLatest(sessionId);
        sourceText = sc
          ? `${sc.analysis.title}. ${sc.analysis.spokenSummary}`
          : "No screen has been shared yet.";
      } else if (/^(?:the |latest )?news\b/i.test(targetFolded)) {
        const articles = getCachedNews();
        sourceText =
          articles.length > 0
            ? articles
                .slice(0, 5)
                .map((a) => `${a.title}. ${a.summary}`)
                .join(" ")
            : "No live news headlines are cached yet. Ask for latest news first.";
      }

      const result = this.summarize(sourceText, mode, mode === "kid" ? 4 : 3);
      return this.reply(sessionId, result.summary, language, "summarize", null, {
        mode: result.mode,
        key_points: result.keyPoints,
        action_items: result.actionItems,
        key_numbers: result.keyNumbers,
        compression_ratio: result.compressionRatio,
      });
    }

    // 3b7. Deep & critical multi-source local search
    const deepMatch = cleaned.match(
      /^(?:please\s+)?(?:deep search|critical search|critical check|research|investigate|analy[sz]e|dig deep(?: into)?|search deeply(?: for)?)(?:\s+on|\s+about|\s+for|\s*:)?\s+(.+)$/i,
    );
    if (deepMatch) {
      const report = this.deepSearch(deepMatch[1].trim(), sessionId, language);
      return this.reply(
        sessionId,
        report.spokenSummary,
        language,
        "deep_search",
        null,
        {
          confidence: report.confidence,
          evidence: report.evidence,
          risks_and_caveats: report.risksAndCaveats,
          recommended_action: report.recommendedAction,
          sources_searched: report.sourcesSearched,
          duration_ms: report.durationMs,
        },
      );
    }

    // 3b8. Instant cached news lookup (when respond() is called synchronously)
    if (
      /\b(?:latest news|breaking news|any news|news today|check news|headlines?|kaseebo|kaseɛbɔ)\b/i.test(
        folded,
      )
    ) {
      const cached = getCachedNews();
      const msg =
        cached.length > 0
          ? isTwi
            ? `Kaseɛbɔ a ɛwɔ me cache mu: ${cached
                .slice(0, 3)
                .map((a, i) => `${i + 1}, ${a.title} (${a.source})`)
                .join(". ")}.`
            : `Latest cached headlines: ${cached
                .slice(0, 3)
                .map((a, i) => `${i + 1}, ${a.title} (${a.source})`)
                .join(". ")}.`
          : isTwi
            ? "News feeds nni me cache mu ɛ. Fa /api/v1/news anaa respondAsync na menkɔtwe live headlines."
            : "No live headlines are cached yet. Use the live news check endpoint to fetch real public feeds.";
      return this.reply(sessionId, msg, language, "latest_news", null, {
        cached: true,
        articles: cached.slice(0, 5),
      });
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
      /\b(?:what can you do|who are you|help me|how do you work|what should i do next|dɛn na wobɛtumi|hwan ne wo)\b/i.test(
        folded,
      )
    ) {
      const activeRole = this.getUserRole(sessionId);
      if (activeRole) {
        return this.reply(
          sessionId,
          getRoleNextStepGuidance(activeRole, language),
          language,
          "open_qa",
          null,
          { user_role: activeRole },
        );
      }
      const replyText = isTwi
        ? "Me ne Kofi, GHarvest assistant a ɛnni external API. Metumi abue screens, maboa akuafo atɔn nnɔbae, ahwehwɛ buyers, aboa buyers ahwehwɛ nnɔbae, ahwehwɛ transporters, acheck orders, mabu akonta ne break-even, ne abua afuo ho nsɛm wɔ Twi ne English mu. Ka sɛ 'I am a farmer', 'buyer', anaa 'transporter' ma mekyerɛ wo kwan."
        : "I am Kofi, GHarvest's local assistant with zero external AI APIs. I can guide farmers, buyers, transporters, and processors with produce listings, buyer discovery, bulk sourcing, transportation, order guidance, app steps, calculations, planting calendars, and crop-health guidance in English and Twi. Tell me your role (farmer, buyer, transporter, or processor) for tailored help.";
      return this.reply(sessionId, replyText, language, "open_qa");
    }

    // 3e. Resume or edit last sell draft ("Can I change the price?", "resume listing")
    if (mem.lastSellDraft) {
      const editField = this.detectPendingEditQuestion(cleaned);
      const wantsResume = /\b(?:resume|continue)\s+(?:my\s+)?(?:listing|draft|selling)\b/i.test(folded);
      if (editField || wantsResume) {
        const restored: PendingFlow = {
          ...mem.lastSellDraft,
          step: "confirm_listing",
        };
        this.pendingFlow.set(sessionId, restored);
        if (editField && this.tryEditPendingFlow(restored, cleaned)) {
          return this.advanceSellFlow(sessionId, restored, language, false);
        }
        if (editField === "price") {
          restored.step = "ask_price";
          return this.reply(
            sessionId,
            isTwi
              ? `Aane! Dɛn ne boɔ foforɔ a wopɛ ma ${restored.crop || "nnɔbae"} baako?`
              : `Yes, referring to your ${restored.crop || "produce"} draft — what new price per ${(restored.unit || "unit").replace(/s$/, "")} would you like? Note: changing a published listing requires your confirmation.`,
            language,
            "sell_produce_flow",
            "sell",
            { crop: restored.crop, quantity: restored.quantity, price: restored.price, location: restored.location },
            true,
          );
        }
        return this.advanceSellFlow(sessionId, restored, language, false);
      }
    }

    // 3f. Orders & transaction status / honest guidance
    const orderRes = tryHandleOrderQuery(cleaned, language, this.platformAdapter);
    if (orderRes) {
      return this.reply(
        sessionId,
        orderRes.reply,
        language,
        orderRes.intent,
        orderRes.navTarget,
        orderRes.slots,
      );
    }

    // 3g. Step-by-step GHarvest application guide
    const appGuide = matchAppGuide(cleaned, language);
    if (appGuide) {
      return this.reply(
        sessionId,
        appGuide.reply,
        language,
        "app_guide",
        appGuide.navTarget,
        { guide_id: appGuide.id },
      );
    }

    // 3h. Farmer buyer discovery (never invents buyers!)
    if (isBuyerDiscoveryQuery(cleaned)) {
      const targetCrop = extractCrop(cleaned) ?? mem.lastCrop;
      const loc = extractProduceLocation(cleaned);
      const buyerRes = this.platformAdapter.searchBuyers
        ? this.platformAdapter.searchBuyers({ crop: targetCrop, location: loc ?? undefined })
        : { status: "unavailable" as const, records: [] };
      if (buyerRes.status === "ok" && buyerRes.records.length > 0) {
        const formatted = buyerRes.records
          .slice(0, 3)
          .map(
            (b) =>
              `${b.name} (${b.location}) looking for ${b.crops.join(", ")}${b.requirements ? ` — ${b.requirements}` : ""}`,
          )
          .join("; ");
        return this.reply(
          sessionId,
          isTwi
            ? `Mihuu buyers yi wɔ GHarvest: ${formatted}. Hwɛ wɔn requirements ansa na woakasa akyerɛ wɔn.`
            : `I found these buyers on GHarvest: ${formatted}. Review their requirements before contacting them.`,
          language,
          "find_buyers",
          "market",
          { crop: targetCrop, location: loc, buyers: buyerRes.records, source: "platform_record" },
        );
      }
      if (buyerRes.status === "ok") {
        return this.reply(
          sessionId,
          isTwi
            ? `Mennnya buyer biara a ɛpɛ ${targetCrop || "nnɔbae yi"} seesei wɔ GHarvest. Menhyɛ buyers din a ɛnni hɔ.`
            : `No active buyers matched ${targetCrop || "your produce"}${loc ? ` around ${loc}` : ""} on GHarvest right now. I will not invent buyer interest.`,
          language,
          "find_buyers",
          "market",
          { crop: targetCrop, location: loc, buyers: [], source: "platform_record" },
        );
      }
      return this.reply(
        sessionId,
        isTwi
          ? `Menntumi nhwehwɛ buyers mma ${targetCrop || "wo nnɔbae"} seesei efisɛ GHarvest buyer directory nni connection. Menhyɛ buyer biara din. Mɛbue Market na wobɛtumi nso de wo listing ato gua.`
          : `I cannot search active buyers for ${targetCrop || "your produce"}${loc ? ` around ${loc}` : ""} right now because the GHarvest buyer directory is not connected. I will not invent buyers or claim anyone is interested. I can open Market or help you create a produce listing.`,
        language,
        "find_buyers",
        "market",
        { crop: targetCrop, location: loc, buyers: [], source: "unavailable" },
      );
    }

    // 3i. Buyer / processor / stakeholder bulk sourcing
    if (isBulkSourcingQuery(cleaned)) {
      const targetCrop = extractCrop(cleaned);
      const qty = extractPrimaryNumber(cleaned);
      const unit = extractUnit(cleaned) || "bags";
      const loc = extractProduceLocation(cleaned);
      const listRes = this.platformAdapter.searchListings
        ? this.platformAdapter.searchListings({
            crop: targetCrop ?? undefined,
            minQuantity: qty ?? undefined,
            location: loc ?? undefined,
          })
        : { status: "unavailable" as const, records: [] };

      if (listRes.status === "ok" && listRes.records.length > 0) {
        const listed = listRes.records.filter((r) => r.status === "listed");
        const reserved = listRes.records.filter((r) => r.status === "reserved");
        const purchased = listRes.records.filter((r) => r.status === "purchased");
        const preview = listed
          .slice(0, 3)
          .map((r) => `${r.farmerName}: ${r.quantity} ${r.unit} of ${r.crop} at ${formatCurrency(r.pricePerUnit)} cedis (${r.location}, listed)`)
          .join("; ");
        return this.reply(
          sessionId,
          isTwi
            ? `Available listed produce: ${preview || "biara nni hɔ seesei"}. Note: listed=${listed.length}, reserved=${reserved.length}, purchased=${purchased.length}.`
            : `Currently listed produce: ${preview || "none available"}. Status breakdown: ${listed.length} listed (not yet reserved), ${reserved.length} reserved, and ${purchased.length} purchased.`,
          language,
          "bulk_sourcing",
          "market",
          {
            crop: targetCrop,
            quantity: qty,
            unit,
            location: loc,
            listings: listRes.records,
            source: "platform_record",
          },
        );
      }

      const bulkHint =
        qty && qty >= 50
          ? isTwi
            ? ` Sɛ okuafo baako nni ${unit} ${qty} nyinaa a, wobɛtumi aka akuafo pii abom (multi-farm sourcing ne multi-farm pickup transport).`
            : ` If no single farm has ${qty} ${unit}, you can combine listings from multiple farms and coordinate a multi-farm pickup.`
          : "";
      return this.reply(
        sessionId,
        isTwi
          ? `Mehwɛ sɛ wohia ${qty ? `${qty} ${unit} ` : ""}${targetCrop || "nnɔbae"}${loc ? ` wɔ ${loc}` : ""}. GHarvest live listings database nni connection seesei, enti menntumi nkyerɛ listed anaa reserved produce. Menhyɛ sellers din.${bulkHint}`
          : `I noted your sourcing request for ${qty ? `${qty} ${unit} of ` : ""}${targetCrop || "produce"}${loc ? ` around ${loc}` : ""}. I cannot verify available listings right now because the GHarvest live listings database is not connected, so I cannot confirm what is listed, reserved, or purchased.${bulkHint}`,
        language,
        "bulk_sourcing",
        "market",
        {
          crop: targetCrop,
          quantity: qty,
          unit,
          location: loc,
          multi_farm_eligible: Boolean(qty && qty >= 50),
          source: listRes.status === "ok" ? "platform_record" : "unavailable",
        },
      );
    }

    // 3j. Guided transport & multi-farm logistics flow trigger
    if (isTransportLogisticsRequest(cleaned)) {
      const ts = extractTransportSlots(cleaned);
      const tf: PendingTransportFlow = {
        step: "ask_pickup",
        language,
        ...ts,
      };
      this.pendingTransportFlow.set(sessionId, tf);
      return this.advanceTransportFlow(sessionId, tf, language, true);
    }

    // 3k. Vague yellow-leaves diagnostic follow-up (ask before prescribing!)
    if (isVagueYellowLeavesQuery(cleaned)) {
      const diagCrop = extractCrop(cleaned) ?? mem.lastCrop;
      this.pendingDiagnosis.set(sessionId, {
        crop: diagCrop,
        symptom: "yellow_leaves",
        language,
      });
      const prompt = isTwi
        ? `Ahahan a ayɛ akokɔsradeɛ wɔ ${diagCrop || "wo nnɔbae"} so tumi firi nsuo haw, nutrients a ɛso sua, anaa mmoawa ne nyarewa. So ahahan dedaw a ɛwɔ aseɛ na ɛdi kan yɛ akokɔsradeɛ, anaa ahahan foforɔ a ɛwɔ soro?`
        : `Yellow leaves on ${diagCrop || "your plants"} can have several causes, including watering problems, nutrient deficiencies, and pests or diseases. Are the older leaves at the bottom turning yellow, or are the new leaves at the top turning yellow?`;
      return this.reply(
        sessionId,
        prompt,
        language,
        "diagnosis_followup",
        null,
        {
          crop: diagCrop,
          awaiting: "leaf_position",
          info_type: "agricultural_guidance_needs_followup",
        },
        true,
      );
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
      const activeRole = this.getUserRole(sessionId);
      const replyText = isThanks
        ? isTwi
          ? "Ɛyɛ! Ka sɛ wohia mmoa foforɔ biara."
          : "You are welcome! Let me know anytime you need help."
        : activeRole
          ? isTwi
            ? `Akwaaba! ${getRoleNextStepGuidance(activeRole, language)}`
            : `Welcome! ${getRoleNextStepGuidance(activeRole, language)}`
          : isTwi
            ? "Akwaaba! Wobɛpɛ sɛ wotɔn nnɔbae, hwehwɛ buyers, gye afuo afotu, anaa hwehwɛ lɔre?"
            : "Welcome! What would you like to do today? You can sell your produce, find buyers, get farming advice, or arrange transportation.";
      return this.reply(sessionId, replyText, language, "greeting");
    }

    const crop = extractCrop(cleaned);

    // 6. Execute: SELL (supports one-shot multi-slot & negation awareness!)
    const wantsSell =
      ["sell", "for sale", "tɔn", "metɔn", "list produce", "post listing"].some((word) =>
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
      const loc = extractProduceLocation(cleaned);
      const avail = extractAvailability(cleaned);
      const newFlow: PendingFlow = {
        step: "ask_crop",
        language,
        crop: extracted.crop,
        quantity: extracted.quantity,
        price: extracted.price,
        unit: extracted.unit || extractUnit(cleaned) || undefined,
        location: loc || undefined,
        availability: avail || undefined,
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

    if (passiveFacts.length > 0 && cmdMatches.length === 0) {
      const summary = passiveFacts
        .map((f) => `${f.key.replace(/_/g, " ")} = ${f.value}`)
        .join(", ");
      const userName = passiveFacts.find((f) => f.key === "user_name")?.value;
      const ack = isTwi
        ? `Yoo${userName ? `, Akwaaba ${userName}` : ""}! Makora wei wɔ me memory mu: ${summary}.`
        : `${userName ? `Nice to meet you, ${userName}! ` : "Got it! "}I saved that in my live memory: ${summary}.`;
      return this.reply(sessionId, ack, language, "memory_save", null, {
        learned: passiveFacts,
      });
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
