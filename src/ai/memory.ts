/**
 * Fast, zero-API live working memory & reasoning trace store.
 *
 * Remembers structured facts the user shares during a session (name, location,
 * farm crops, child's age, custom "remember that ..." notes), tracks the
 * latest active entities, stores concise reasoning steps ("observed -> recalled
 * -> inferred -> decided"), and supports instant recall or selective forgetting.
 */

import { normalizeText } from "./nlp.js";

export interface MemoryFact {
  id: number;
  key: string;
  value: string;
  category: "profile" | "farm" | "family" | "preference" | "note";
  updatedAt: string;
}

export interface ReasoningStep {
  timestamp: string;
  query: string;
  observed: string;
  recalled: string[];
  inferred: string;
  decision: string;
  confidence: "high" | "medium" | "low";
  durationMs: number;
}

export interface LiveSessionMemory {
  facts: Map<string, MemoryFact>;
  recentEntities: string[];
  recentTopics: string[];
  reasoningTrace: ReasoningStep[];
  activeKidTopic?: string;
  activeKidStep?: number;
  lastSummarySource?: string;
  nextFactId: number;
}

const MAX_FACTS_PER_SESSION = 64;
const MAX_TRACE_ITEMS = 12;
const MAX_RECENT = 12;

export class LiveMemoryStore {
  private readonly sessions = new Map<string, LiveSessionMemory>();
  private onChange?: () => void;

  setOnChange(cb: () => void): void {
    this.onChange = cb;
  }

  exportState(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [sid, s] of this.sessions.entries()) {
      out[sid] = {
        facts: Array.from(s.facts.entries()),
        recentEntities: s.recentEntities,
        recentTopics: s.recentTopics,
        reasoningTrace: s.reasoningTrace,
        activeKidTopic: s.activeKidTopic,
        activeKidStep: s.activeKidStep,
        nextFactId: s.nextFactId,
      };
    }
    return out;
  }

  importState(raw?: Record<string, unknown>): void {
    if (!raw) return;
    for (const [sid, val] of Object.entries(raw)) {
      if (!val || typeof val !== "object" || Array.isArray(val)) continue;
      const obj = val as Record<string, unknown>;
      const facts = new Map<string, MemoryFact>();
      if (Array.isArray(obj.facts)) {
        for (const pair of obj.facts) {
          if (Array.isArray(pair) && pair.length === 2 && typeof pair[0] === "string" && pair[1]) {
            facts.set(pair[0], pair[1] as MemoryFact);
          }
        }
      }
      this.sessions.set(sid, {
        facts,
        recentEntities: Array.isArray(obj.recentEntities) ? (obj.recentEntities as string[]) : [],
        recentTopics: Array.isArray(obj.recentTopics) ? (obj.recentTopics as string[]) : [],
        reasoningTrace: Array.isArray(obj.reasoningTrace)
          ? (obj.reasoningTrace as ReasoningStep[]).slice(-MAX_TRACE_ITEMS)
          : [],
        activeKidTopic: typeof obj.activeKidTopic === "string" ? obj.activeKidTopic : undefined,
        activeKidStep: typeof obj.activeKidStep === "number" ? obj.activeKidStep : undefined,
        nextFactId: typeof obj.nextFactId === "number" ? obj.nextFactId : 1,
      });
    }
  }

  private getState(sessionId: string): LiveSessionMemory {
    let state = this.sessions.get(sessionId);
    if (!state) {
      state = {
        facts: new Map(),
        recentEntities: [],
        recentTopics: [],
        reasoningTrace: [],
        nextFactId: 1,
      };
      this.sessions.set(sessionId, state);
    }
    return state;
  }

  clearSession(sessionId: string): void {
    this.sessions.delete(sessionId);
    this.onChange?.();
  }

  rememberFact(
    sessionId: string,
    key: string,
    value: string,
    category: MemoryFact["category"] = "note",
  ): MemoryFact {
    const state = this.getState(sessionId);
    const normKey = key.trim().toLowerCase().slice(0, 64);
    const cleanVal = value.trim().slice(0, 320);

    const existing = state.facts.get(normKey);
    const fact: MemoryFact = {
      id: existing ? existing.id : state.nextFactId++,
      key: normKey,
      value: cleanVal,
      category,
      updatedAt: new Date().toISOString(),
    };
    state.facts.set(normKey, fact);

    if (state.facts.size > MAX_FACTS_PER_SESSION) {
      const oldestKey = state.facts.keys().next().value;
      if (oldestKey) state.facts.delete(oldestKey);
    }
    this.onChange?.();
    return fact;
  }

  listFacts(sessionId: string): MemoryFact[] {
    return Array.from(this.getState(sessionId).facts.values());
  }

  searchFacts(sessionId: string, query: string): MemoryFact[] {
    const q = normalizeText(query, true);
    if (!q) return this.listFacts(sessionId);
    const qTokens = q.split(/\s+/).filter((t) => t.length >= 2);
    return this.listFacts(sessionId).filter((fact) => {
      const hay = normalizeText(`${fact.key} ${fact.value} ${fact.category}`, true);
      return qTokens.some((tok) => hay.includes(tok));
    });
  }

  recordEntity(sessionId: string, entity: string): void {
    const clean = entity.trim();
    if (!clean) return;
    const state = this.getState(sessionId);
    state.recentEntities = [
      clean,
      ...state.recentEntities.filter((e) => e.toLowerCase() !== clean.toLowerCase()),
    ].slice(0, MAX_RECENT);
  }

  recordTopic(sessionId: string, topic: string): void {
    const clean = topic.trim();
    if (!clean) return;
    const state = this.getState(sessionId);
    state.recentTopics = [
      clean,
      ...state.recentTopics.filter((t) => t.toLowerCase() !== clean.toLowerCase()),
    ].slice(0, MAX_RECENT);
  }

  recordReasoning(
    sessionId: string,
    step: Omit<ReasoningStep, "timestamp">,
  ): void {
    const state = this.getState(sessionId);
    state.reasoningTrace.push({
      ...step,
      timestamp: new Date().toISOString(),
    });
    if (state.reasoningTrace.length > MAX_TRACE_ITEMS) {
      state.reasoningTrace.splice(0, state.reasoningTrace.length - MAX_TRACE_ITEMS);
    }
  }

  getReasoningTrace(sessionId: string): ReasoningStep[] {
    return this.getState(sessionId).reasoningTrace.map((s) => ({
      ...s,
      recalled: [...s.recalled],
    }));
  }

  getSnapshot(sessionId: string): {
    facts: MemoryFact[];
    recentEntities: string[];
    recentTopics: string[];
    reasoningTrace: ReasoningStep[];
  } {
    const state = this.getState(sessionId);
    return {
      facts: Array.from(state.facts.values()),
      recentEntities: [...state.recentEntities],
      recentTopics: [...state.recentTopics],
      reasoningTrace: state.reasoningTrace.slice(-5),
    };
  }

  setKidContext(sessionId: string, topic: string, step: number): void {
    const state = this.getState(sessionId);
    state.activeKidTopic = topic;
    state.activeKidStep = step;
  }

  getKidContext(sessionId: string): { topic?: string; step: number } {
    const state = this.getState(sessionId);
    return { topic: state.activeKidTopic, step: state.activeKidStep ?? 0 };
  }

  /**
   * Automatically pick up useful user facts from natural speech without needing
   * a rigid command, e.g. "my name is Ama", "my farm is in Tamale", "my son is 9".
   */
  passiveLearn(sessionId: string, text: string): MemoryFact[] {
    const learned: MemoryFact[] = [];
    const cleaned = (text || "").trim();
    if (!cleaned || cleaned.includes("?")) return learned;

    const nameMatch = cleaned.match(
      /\b(?:my name is|call me|i am called|me din de)\s+([A-ZÀ-ÿ][a-zA-ZÀ-ÿ'\-]{1,28})(?:\s+(?!(?:and|or|but|from|in|at|with|my|i|who|ne|anaa)\b)([A-ZÀ-ÿ][a-zA-ZÀ-ÿ'\-]{1,28}))?/i,
    );
    if (nameMatch) {
      const candidate = [nameMatch[1], nameMatch[2]].filter(Boolean).join(" ").trim();
      if (!/^(?:selling|looking|going|trying|checking|asking|buying|fine|good|here)$/i.test(candidate)) {
        learned.push(this.rememberFact(sessionId, "user_name", candidate, "profile"));
      }
    }

    const locMatch = cleaned.match(/\b(?:my farm is in|i live in|i am in|i farm in|i'm in|from)\s+([A-Z][a-zA-Z\- ]{2,28})(?:[.!,]|$)/);
    if (locMatch) {
      const loc = locMatch[1].trim();
      if (loc.length >= 3) {
        learned.push(this.rememberFact(sessionId, "location", loc, "farm"));
      }
    }

    const growMatch = cleaned.match(/\b(?:i grow|i plant|i farm|we grow|we plant)\s+([a-zA-Z, ]{3,50})(?:[.!]|$)/i);
    if (growMatch) {
      learned.push(this.rememberFact(sessionId, "main_crops", growMatch[1].trim(), "farm"));
    }

    const kidAgeMatch = cleaned.match(/\b(?:my (?:kid|child|son|daughter|ward) is)\s+(\d{1,2})(?:\s+years?\s+old)?\b/i);
    if (kidAgeMatch) {
      const age = Number.parseInt(kidAgeMatch[1], 10);
      if (age >= 3 && age <= 18) {
        learned.push(this.rememberFact(sessionId, "child_age", String(age), "family"));
      }
    }

    const farmSizeMatch = cleaned.match(/\b(?:my farm is|i have)\s+(\d+(?:\.\d+)?)\s*(acres?|hectares?|plots?)\b/i);
    if (farmSizeMatch) {
      learned.push(
        this.rememberFact(
          sessionId,
          "farm_size",
          `${farmSizeMatch[1]} ${farmSizeMatch[2].toLowerCase()}`,
          "farm",
        ),
      );
    }

    return learned;
  }

  /**
   * Handle explicit memory commands ("remember that ...", "what do you remember?",
   * "what is my name?", "show your reasoning", "forget everything").
   */
  tryHandleCommand(
    sessionId: string,
    text: string,
    language: string,
  ): { intent: string; reply: string; slots: Record<string, unknown> } | null {
    const cleaned = (text || "").trim();
    const folded = normalizeText(cleaned, true);
    const isTwi = language === "tw";

    // Explicit "remember that ..." / "remember: ..." / "kae sɛ ..."
    const remMatch = cleaned.match(
      /^(?:please\s+)?(?:remember(?:\s+that|\s+this)?|keep in mind(?:\s+that)?|save to memory|memorize|kae(?:\s+se|\s+sɛ)?)[:\s]+(.+)$/i,
    );
    if (remMatch) {
      const factText = remMatch[1].trim();
      const kv = factText.match(/^([^:=]{2,40}?)\s+(?:is|=|:)\s+(.+)$/i);
      const fact = kv
        ? this.rememberFact(sessionId, kv[1].replace(/^my\s+/i, "").trim(), kv[2].trim(), "note")
        : this.rememberFact(sessionId, `note_${this.getState(sessionId).nextFactId}`, factText, "note");
      return {
        intent: "memory_save",
        reply: isTwi
          ? `Yoo, makae wɔ me memory mu: ${fact.value}.`
          : `Got it, I saved that in my live memory: ${fact.value}.`,
        slots: { memory_fact: fact },
      };
    }

    // Forget memory
    if (
      /^(?:please\s+)?(?:forget everything|clear (?:my |your )?memory|wipe memory|reset memory|were fi ne nyinaa)[!.,\s]*$/i.test(
        folded,
      )
    ) {
      this.getState(sessionId).facts.clear();
      this.getState(sessionId).reasoningTrace.length = 0;
      return {
        intent: "memory_clear",
        reply: isTwi
          ? "Yoo, mapopa wo memory facts ne reasoning trace nyinaa."
          : "Okay, I have cleared your saved memory facts and reasoning trace for this session.",
        slots: {},
      };
    }

    // Forget specific keyword
    const forgetOne = cleaned.match(/^(?:please\s+)?forget\s+(?:about\s+)?(.+?)[!.]*$/i);
    if (forgetOne) {
      const target = normalizeText(forgetOne[1], true);
      const state = this.getState(sessionId);
      let removed = 0;
      for (const [k, f] of state.facts.entries()) {
        if (
          normalizeText(k, true).includes(target) ||
          normalizeText(f.value, true).includes(target)
        ) {
          state.facts.delete(k);
          removed += 1;
        }
      }
      if (removed > 0) {
        return {
          intent: "memory_delete",
          reply: isTwi
            ? `Yoo, mayi "${forgetOne[1]}" afi me memory mu.`
            : `Okay, I removed ${removed} matching item(s) about "${forgetOne[1]}" from memory.`,
          slots: { removed },
        };
      }
    }

    // Show live reasoning trace ("how did you figure that out?", "show reasoning", "why did you say that?")
    if (
      /\b(?:show (?:your )?reasoning|reasoning trace|how did you (?:know|decide|figure|get)|why did you say that|explain your thinking|think process)\b/i.test(
        folded,
      )
    ) {
      const trace = this.getReasoningTrace(sessionId);
      if (trace.length === 0) {
        return {
          intent: "reasoning_trace",
          reply: isTwi
            ? "Mennya nnyɛɛ reasoning step biara ɛ. Bisa me asɛm na mɛkyerɛ wo sɛnea medwen ho."
            : "I do not have any reasoning steps yet in this session. Ask me a question and I will track how I reasoned it.",
          slots: { trace: [] },
        };
      }
      const last = trace[trace.length - 1];
      return {
        intent: "reasoning_trace",
        reply: isTwi
          ? `Me reasoning a ɛtwa toɔ: Mehunuu "${last.observed}". Mekaee ${last.recalled.length > 0 ? last.recalled.join(", ") : "memory biara nni hɔ"}. Megyinaa so kaa sɛ: ${last.decision} (confidence: ${last.confidence}, ${last.durationMs.toFixed(1)} ms).`
          : `For your last turn, I observed: ${last.observed}. I recalled: ${last.recalled.length > 0 ? last.recalled.join(", ") : "no prior facts"}. Then I inferred: ${last.inferred}, and chose: ${last.decision} (${last.confidence} confidence, ${last.durationMs.toFixed(1)} ms).`,
        slots: { last_reasoning: last, trace_count: trace.length },
      };
    }

    // Recall specific personal facts ("what is my name?", "where is my farm?", "what do I grow?")
    if (/\b(?:what is my name|whats my name|who am i|me din de sɛn|me din de sen)\b/i.test(folded)) {
      const f = this.getState(sessionId).facts.get("user_name");
      return {
        intent: "memory_recall",
        reply: f
          ? isTwi
            ? `Wo din de ${f.value}.`
            : `Your name is ${f.value}.`
          : isTwi
            ? "Wonnya nnkaa wo din nkyerɛɛ me. Ka sɛ 'my name is...'."
            : "You have not told me your name yet. Say 'my name is ...' and I will remember it.",
        slots: f ? { memory_fact: f } : {},
      };
    }

    if (/\b(?:where is my farm|where do i live|where am i from|me afuo wɔ he|hefa na me afuo wo)\b/i.test(folded)) {
      const f = this.getState(sessionId).facts.get("location");
      return {
        intent: "memory_recall",
        reply: f
          ? isTwi
            ? `Wo afuo anaa baabi a wowɔ yɛ ${f.value}.`
            : `I remember your location is ${f.value}.`
          : isTwi
            ? "Wonnya nnkaa baabi a wo afuo wɔ nkyerɛɛ me."
            : "You have not told me where your farm is yet. Tell me 'my farm is in Kumasi' for example.",
        slots: f ? { memory_fact: f } : {},
      };
    }

    // General memory recall ("what do you remember about me?", "show my memory")
    if (
      /\b(?:what do you remember|what have i told you|show (?:my )?memory|my memory|recall facts|deɛn na wokae|den na wokae)\b/i.test(
        folded,
      )
    ) {
      const facts = this.listFacts(sessionId);
      const state = this.getState(sessionId);
      if (facts.length === 0 && state.recentTopics.length === 0) {
        return {
          intent: "memory_recall",
          reply: isTwi
            ? "Mennya nnkoraa biribiara wɔ me memory mu. Ka sɛ 'remember that...' anaa ka wo din ne wo afuo."
            : "My live memory is empty for this session. Say 'remember that ...' or tell me your name, location, or crops.",
          slots: { facts: [] },
        };
      }
      const list = facts
        .slice(0, 6)
        .map((f) => `${f.key.replace(/_/g, " ")}: ${f.value}`)
        .join("; ");
      const topics =
        state.recentTopics.length > 0
          ? ` Recent topics: ${state.recentTopics.slice(0, 4).join(", ")}.`
          : "";
      return {
        intent: "memory_recall",
        reply: isTwi
          ? `Mekae wei: ${list || "facts biara nni hɔ"}.${topics}`
          : `Here is what I remember live: ${list || "no saved facts yet"}.${topics}`,
        slots: { facts, recent_topics: state.recentTopics },
      };
    }

    return null;
  }
}
