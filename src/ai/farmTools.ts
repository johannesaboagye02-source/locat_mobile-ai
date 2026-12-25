/**
 * Local in-session Farm Notes / Reminders & Quick Profit/Expense Ledger.
 * Purely in-memory per session (zero external database / zero API).
 */

import { extractPrimaryNumber, normalizeText } from "./nlp.js";

export interface FarmNote {
  id: number;
  text: string;
  done: boolean;
  createdAt: string;
}

export interface LedgerEntry {
  id: number;
  type: "expense" | "sale";
  amount: number;
  description: string;
  createdAt: string;
}

export interface FarmToolResult {
  intent: string;
  reply: string;
  slots: Record<string, unknown>;
}

export class LocalFarmNotebook {
  private readonly notes = new Map<string, FarmNote[]>();
  private readonly ledger = new Map<string, LedgerEntry[]>();
  private nextId = 1;
  private onChange?: () => void;

  setOnChange(cb: () => void): void {
    this.onChange = cb;
  }

  exportState(): Record<string, unknown> {
    const notesObj: Record<string, FarmNote[]> = {};
    for (const [sid, list] of this.notes.entries()) notesObj[sid] = list;
    const ledgerObj: Record<string, LedgerEntry[]> = {};
    for (const [sid, list] of this.ledger.entries()) ledgerObj[sid] = list;
    return { nextId: this.nextId, notes: notesObj, ledger: ledgerObj };
  }

  importState(raw?: Record<string, unknown>): void {
    if (!raw) return;
    if (typeof raw.nextId === "number" && raw.nextId > this.nextId) {
      this.nextId = raw.nextId;
    }
    if (raw.notes && typeof raw.notes === "object" && !Array.isArray(raw.notes)) {
      for (const [sid, list] of Object.entries(raw.notes)) {
        if (Array.isArray(list)) this.notes.set(sid, list as FarmNote[]);
      }
    }
    if (raw.ledger && typeof raw.ledger === "object" && !Array.isArray(raw.ledger)) {
      for (const [sid, list] of Object.entries(raw.ledger)) {
        if (Array.isArray(list)) this.ledger.set(sid, list as LedgerEntry[]);
      }
    }
  }

  notifyChanged(): void {
    this.onChange?.();
  }

  clearSession(sessionId: string): void {
    this.notes.delete(sessionId);
    this.ledger.delete(sessionId);
    this.onChange?.();
  }

  listNotes(sessionId: string): FarmNote[] {
    return this.getNotes(sessionId).map((n) => ({ ...n }));
  }

  listLedger(sessionId: string): LedgerEntry[] {
    return this.getLedger(sessionId).map((e) => ({ ...e }));
  }

  private getNotes(sessionId: string): FarmNote[] {
    let list = this.notes.get(sessionId);
    if (!list) {
      list = [];
      this.notes.set(sessionId, list);
    }
    return list;
  }

  private getLedger(sessionId: string): LedgerEntry[] {
    let list = this.ledger.get(sessionId);
    if (!list) {
      list = [];
      this.ledger.set(sessionId, list);
    }
    return list;
  }

  tryHandle(
    sessionId: string,
    text: string,
    language: string,
  ): FarmToolResult | null {
    const isTwi = language === "tw";
    const trimmed = text.trim();
    const folded = normalizeText(trimmed, true);

    // --- LEDGER: clear ---
    if (/\b(?:clear|reset|delete)\s+(?:my\s+)?(?:ledger|expenses?|sales?|records?|accounts?)\b/i.test(folded)) {
      this.ledger.delete(sessionId);
      return {
        intent: "ledger_clear",
        slots: {},
        reply: isTwi
          ? "Yoo, mapepa wo session ledger no nyinaa."
          : "Cleared your session expense and sale ledger.",
      };
    }

    // --- LEDGER: show balance / summary ---
    if (
      /\b(?:show|view|check|read|what is|whats)\s+(?:my\s+)?(?:ledger|balance|farm balance|profit so far|expenses?|sales?\s+summary|accounts?)\b/i.test(
        folded,
      ) ||
      /^(?:my\s+)?(?:ledger|farm balance|balance|expenses summary)$/i.test(folded)
    ) {
      const entries = this.getLedger(sessionId);
      if (entries.length === 0) {
        return {
          intent: "ledger_summary",
          slots: { sales: 0, expenses: 0, net: 0, count: 0 },
          reply: isTwi
            ? "Wo nni expense anaa sale biara wɔ session yi mu. Ka sɛ 'Log expense 200 cedis for fertilizer' na mɛkora so."
            : "No session records yet. Try 'Log expense 200 cedis for fertilizer' or 'Record sale 1200 cedis for maize'.",
        };
      }
      let totalSales = 0;
      let totalExpenses = 0;
      for (const e of entries) {
        if (e.type === "sale") totalSales += e.amount;
        else totalExpenses += e.amount;
      }
      const net = totalSales - totalExpenses;
      return {
        intent: "ledger_summary",
        slots: {
          sales: Number(totalSales.toFixed(2)),
          expenses: Number(totalExpenses.toFixed(2)),
          net: Number(net.toFixed(2)),
          count: entries.length,
        },
        reply: isTwi
          ? `Session yi mu (${entries.length} records): Sales cedis ${totalSales.toFixed(0)}, Expenses cedis ${totalExpenses.toFixed(0)}, ${net >= 0 ? "Mfasoɔ" : "Ka"} cedis ${Math.abs(net).toFixed(0)}.`
          : `Session ledger (${entries.length} entries): Sales ${totalSales.toFixed(0)} cedis, Expenses ${totalExpenses.toFixed(0)} cedis, Net ${net >= 0 ? "profit" : "loss"} ${Math.abs(net).toFixed(0)} cedis.`,
      };
    }

    // --- LEDGER: log expense / record sale ---
    const logExpense = trimmed.match(
      /^(?:log|record|add|save|spent)\s+(?:an?\s+)?(?:expense|cost|spending)\s+(?:of\s+)?(?:gh₵|gh¢|ghc|₵|¢|cedis?\s*)?(\d+(?:\.\d+)?)\s*(?:cedis?|ghc)?\s*(?:for|on|to|-|:)?\s*(.*)$/i,
    );
    const logSale = trimmed.match(
      /^(?:log|record|add|save)\s+(?:a\s+)?(?:sale|income|revenue|earning)\s+(?:of\s+)?(?:gh₵|gh¢|ghc|₵|¢|cedis?\s*)?(\d+(?:\.\d+)?)\s*(?:cedis?|ghc)?\s*(?:for|on|from|-|:)?\s*(.*)$/i,
    );
    if (logExpense || logSale) {
      const isSale = Boolean(logSale);
      const match = (logSale ?? logExpense)!;
      const amount = Number.parseFloat(match[1]);
      const desc = (match[2] || (isSale ? "Farm sale" : "Farm expense")).trim();
      if (Number.isFinite(amount) && amount > 0) {
        const entry: LedgerEntry = {
          id: this.nextId++,
          type: isSale ? "sale" : "expense",
          amount,
          description: desc,
          createdAt: new Date().toISOString(),
        };
        this.getLedger(sessionId).push(entry);
        return {
          intent: isSale ? "ledger_add_sale" : "ledger_add_expense",
          slots: { type: entry.type, amount: entry.amount, description: entry.description },
          reply: isTwi
            ? `Mekora ${isSale ? "sale" : "expense"}: cedis ${amount} (${desc}) wɔ session yi mu.`
            : `Recorded ${entry.type}: ${amount} cedis for ${desc} in this session's ledger.`,
        };
      }
    }

    // --- NOTES: clear ---
    if (/\b(?:clear|delete|remove)\s+(?:all\s+)?(?:my\s+)?(?:notes?|reminders?|tasks?|todo|to-do)\b/i.test(folded)) {
      this.notes.delete(sessionId);
      return {
        intent: "notes_clear",
        slots: {},
        reply: isTwi
          ? "Yoo, mayi wo notes ne reminders no nyinaa."
          : "Cleared all notes and reminders for this session.",
      };
    }

    // --- NOTES: mark done / remove by number ---
    const doneMatch = folded.match(
      /^(?:done(?:\s+with)?|complete|finish|check off|remove|delete)\s+(?:note|reminder|task)\s+#?(\d+)\b/i,
    );
    if (doneMatch) {
      const targetIdx = Number.parseInt(doneMatch[1], 10);
      const list = this.getNotes(sessionId);
      const item = list[targetIdx - 1];
      if (!item) {
        return {
          intent: "notes_update",
          slots: { found: false },
          reply: isTwi
            ? `Manhunu note ${targetIdx}.`
            : `I could not find note #${targetIdx}.`,
        };
      }
      if (/^(?:remove|delete)/i.test(folded)) {
        list.splice(targetIdx - 1, 1);
        return {
          intent: "notes_update",
          slots: { removed: item.text },
          reply: isTwi
            ? `Mayi note ${targetIdx}: ${item.text}.`
            : `Removed note #${targetIdx}: ${item.text}.`,
        };
      }
      item.done = true;
      return {
        intent: "notes_update",
        slots: { completed: item.text },
        reply: isTwi
          ? `Awie note ${targetIdx}: ${item.text}.`
          : `Marked note #${targetIdx} done: ${item.text}.`,
      };
    }

    // --- NOTES: list ---
    if (
      /\b(?:show|list|read|view|what are|whats)\s+(?:my\s+)?(?:notes?|reminders?|tasks?|todo|to-do)\b/i.test(
        folded,
      ) ||
      /^(?:my\s+)?(?:notes?|reminders?|tasks?|todo list)$/i.test(folded)
    ) {
      const list = this.getNotes(sessionId);
      if (list.length === 0) {
        return {
          intent: "notes_list",
          slots: { count: 0 },
          reply: isTwi
            ? "Wo nni note anaa reminder biara seesei. Ka sɛ 'Remind me to water the tomato'."
            : "You have no notes yet. Say 'Remind me to water the tomato' or 'Add note: buy NPK fertilizer'.",
        };
      }
      const formatted = list
        .map((n, idx) => `${idx + 1}. ${n.done ? "[done] " : ""}${n.text}`)
        .join(" | ");
      return {
        intent: "notes_list",
        slots: { count: list.length },
        reply: isTwi
          ? `Wo notes (${list.length}): ${formatted}`
          : `Your session notes (${list.length}): ${formatted}`,
      };
    }

    // --- NOTES: add / remind me ---
    const addNoteMatch = trimmed.match(
      /^(?:remind me(?:\s+to)?|add (?:a )?(?:note|reminder|task):?\s*|note:?\s+|save note:?\s+|kae me sɛ\s+|kae me se\s+)(.+)$/i,
    );
    if (addNoteMatch) {
      const content = addNoteMatch[1].trim().replace(/[.]+$/, "");
      if (content.length > 0) {
        // Guard against "note 50" colliding with bare number
        if (/^\d+$/.test(content) && extractPrimaryNumber(content) !== null) {
          return null;
        }
        const note: FarmNote = {
          id: this.nextId++,
          text: content,
          done: false,
          createdAt: new Date().toISOString(),
        };
        const list = this.getNotes(sessionId);
        list.push(note);
        return {
          intent: "notes_add",
          slots: { note: content, count: list.length },
          reply: isTwi
            ? `Yoo, makae #${list.length}: ${content} (wɔ session yi mu).`
            : `Saved session note #${list.length}: ${content}.`,
        };
      }
    }

    return null;
  }
}
