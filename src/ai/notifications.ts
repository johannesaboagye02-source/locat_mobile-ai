/**
 * Local session-aware notification & "action required" alert center.
 *
 * Tracks incoming alerts (user-created alerts, breaking news alerts, screen
 * errors/required fields, and pending conversation confirmations) so Kofi can
 * proactively warn the user whenever they need to respond to an action.
 */

import { normalizeText } from "./nlp.js";

export type NotificationCategory =
  | "action_required"
  | "reminder"
  | "news"
  | "screen"
  | "market"
  | "system";

export type NotificationPriority = "urgent" | "high" | "normal";

export interface AppNotification {
  id: number;
  title: string;
  body: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  requiresAction: boolean;
  suggestedAction?: string;
  read: boolean;
  dismissed: boolean;
  createdAt: string;
}

export interface CreateNotificationInput {
  title: string;
  body: string;
  category?: NotificationCategory;
  priority?: NotificationPriority;
  requiresAction?: boolean;
  suggestedAction?: string;
}

const MAX_NOTIFICATIONS_PER_SESSION = 50;

export class LocalNotificationCenter {
  private readonly store = new Map<string, AppNotification[]>();
  private nextId = 1;
  private onChange?: () => void;

  setOnChange(cb: () => void): void {
    this.onChange = cb;
  }

  exportState(): Record<string, unknown> {
    const sessions: Record<string, AppNotification[]> = {};
    for (const [sid, list] of this.store.entries()) sessions[sid] = list;
    return { nextId: this.nextId, sessions };
  }

  importState(raw?: Record<string, unknown>): void {
    if (!raw) return;
    if (typeof raw.nextId === "number" && raw.nextId > this.nextId) {
      this.nextId = raw.nextId;
    }
    const sessions = raw.sessions;
    if (sessions && typeof sessions === "object" && !Array.isArray(sessions)) {
      for (const [sid, list] of Object.entries(sessions)) {
        if (Array.isArray(list)) {
          this.store.set(sid, list.slice(0, MAX_NOTIFICATIONS_PER_SESSION) as AppNotification[]);
        }
      }
    }
  }

  private getList(sessionId: string): AppNotification[] {
    let list = this.store.get(sessionId);
    if (!list) {
      list = [];
      this.store.set(sessionId, list);
    }
    return list;
  }

  clearSession(sessionId: string): void {
    this.store.delete(sessionId);
    this.onChange?.();
  }

  push(sessionId: string, input: CreateNotificationInput): AppNotification {
    const list = this.getList(sessionId);
    const note: AppNotification = {
      id: this.nextId++,
      title: input.title.trim().slice(0, 120),
      body: input.body.trim().slice(0, 400),
      category: input.category ?? "system",
      priority: input.priority ?? (input.requiresAction ? "high" : "normal"),
      requiresAction: Boolean(input.requiresAction),
      suggestedAction: input.suggestedAction?.trim().slice(0, 120),
      read: false,
      dismissed: false,
      createdAt: new Date().toISOString(),
    };
    list.unshift(note);
    if (list.length > MAX_NOTIFICATIONS_PER_SESSION) {
      list.length = MAX_NOTIFICATIONS_PER_SESSION;
    }
    this.onChange?.();
    return note;
  }

  list(sessionId: string, onlyUnread = false): AppNotification[] {
    return this.getList(sessionId).filter(
      (n) => !n.dismissed && (!onlyUnread || !n.read),
    );
  }

  getActionRequired(sessionId: string): AppNotification[] {
    return this.list(sessionId, true).filter(
      (n) => n.requiresAction || n.priority === "urgent",
    );
  }

  acknowledge(sessionId: string, id: number, dismiss = false): AppNotification | null {
    const note = this.getList(sessionId).find((n) => n.id === id);
    if (!note) return null;
    note.read = true;
    if (dismiss) note.dismissed = true;
    this.onChange?.();
    return note;
  }

  markAllRead(sessionId: string): number {
    let count = 0;
    for (const n of this.getList(sessionId)) {
      if (!n.read && !n.dismissed) {
        n.read = true;
        count += 1;
      }
    }
    if (count > 0) this.onChange?.();
    return count;
  }

  /**
   * Build a short, TTS-friendly proactive alert banner text if the user has
   * unread urgent or action-required notifications.
   */
  formatProactiveAlert(
    sessionId: string,
    language: string,
    extraActionNeeded?: string,
  ): { text: string | null; count: number; items: AppNotification[] } {
    const urgent = this.getActionRequired(sessionId);
    if (urgent.length === 0 && !extraActionNeeded) {
      return { text: null, count: 0, items: [] };
    }
    const isTwi = language === "tw";
    if (extraActionNeeded && urgent.length === 0) {
      return {
        text: isTwi
          ? `Alert: ${extraActionNeeded}`
          : `Alert: ${extraActionNeeded}`,
        count: 1,
        items: [],
      };
    }
    const top = urgent[0];
    const count = urgent.length;
    const text = isTwi
      ? count === 1
        ? `Alert! Wowɔ notification baako a ehia wo mmuae: ${top.title}.`
        : `Alert! Wowɔ notifications ${count} a ehia wo mmuae. Nea ɛdi kan: ${top.title}.`
      : count === 1
        ? `Alert: You have 1 action-needed notification: ${top.title}.`
        : `Alert: You have ${count} notifications waiting for your response. First: ${top.title}.`;
    return { text, count, items: urgent.slice(0, 5) };
  }

  /**
   * Handle natural voice/text commands for checking, creating, reading,
   * acknowledging, or clearing notifications.
   */
  tryHandleCommand(
    sessionId: string,
    text: string,
    language: string,
  ): { intent: string; reply: string; slots: Record<string, unknown> } | null {
    const cleaned = (text || "").trim();
    const folded = normalizeText(cleaned, true);
    const isTwi = language === "tw";

    // Create a notification / action alert ("notify me: call buyer", "alert me to check rice price")
    const addMatch = cleaned.match(
      /^(?:please\s+)?(?:notify me|alert me|send alert|add notification|add alert)(?:\s+to|\s+that|\s*:|\s+about)?\s+(.+)$/i,
    );
    if (addMatch) {
      const body = addMatch[1].trim();
      const urgent = /\b(?:urgent|asap|important|now|immediately|must|pay|reply|confirm|call)\b/i.test(body);
      const created = this.push(sessionId, {
        title: body.slice(0, 60),
        body,
        category: urgent ? "action_required" : "reminder",
        priority: urgent ? "urgent" : "high",
        requiresAction: urgent || /\b(?:reply|call|respond|pay|confirm|check|submit|send)\b/i.test(body),
        suggestedAction: "respond",
      });
      return {
        intent: "notifications_add",
        reply: isTwi
          ? `Yoo, mayɛ ${created.requiresAction ? "action alert" : "notification"}: "${created.title}".`
          : `Done, I created an alert: "${created.title}"${created.requiresAction ? " (marked action required)" : ""}.`,
        slots: { notification: created },
      };
    }

    // Mark all read / clear notifications
    if (
      /\b(?:mark all (?:notifications |alerts )?(?:as )?read|clear (?:all )?(?:notifications|alerts)|dismiss all)\b/i.test(
        folded,
      )
    ) {
      const clearAll = /\b(?:clear|dismiss)\b/i.test(folded);
      const count = clearAll
        ? this.list(sessionId).reduce((acc, n) => {
            n.read = true;
            n.dismissed = true;
            return acc + 1;
          }, 0)
        : this.markAllRead(sessionId);
      return {
        intent: "notifications_clear",
        reply: isTwi
          ? `Yoo, mayi notifications ${count} afi hɔ.`
          : `Okay, ${clearAll ? "cleared" : "marked as read"} ${count} notification(s).`,
        slots: { count },
      };
    }

    // Read or dismiss a specific notification by index (1-based)
    const ackMatch = folded.match(
      /^(?:read|open|dismiss|mark|acknowledge|clear)\s+(?:notification|alert)\s+(?:number\s+|#)?(\d+)$/i,
    );
    if (ackMatch) {
      const idx = Number.parseInt(ackMatch[1], 10) - 1;
      const items = this.list(sessionId);
      const target = items[idx];
      if (!target) {
        return {
          intent: "notifications_list",
          reply: isTwi
            ? `Mennhu notification numero ${idx + 1}.`
            : `I could not find notification number ${idx + 1}.`,
          slots: { notifications: items },
        };
      }
      const isDismiss = /^(?:dismiss|clear)/i.test(folded);
      this.acknowledge(sessionId, target.id, isDismiss);
      return {
        intent: isDismiss ? "notifications_dismiss" : "notifications_read",
        reply: isDismiss
          ? isTwi
            ? `Yoo, mayi "${target.title}".`
            : `Dismissed alert "${target.title}".`
          : isTwi
            ? `Notification ${idx + 1}: ${target.title}. ${target.body}${target.requiresAction ? " Ehia wo mmuae." : ""}`
            : `Notification ${idx + 1}: ${target.title}. ${target.body}${target.requiresAction ? " Action needed." : ""}`,
        slots: { notification: target },
      };
    }

    // Check notifications / pending actions
    if (
      /\b(?:notifications?|my alerts|any alerts|do i have alerts|check alerts|what actions|pending actions|need(?:s)? (?:my )?(?:response|action)|what do i need to respond|mewo alerts|mewɔ alerts)\b/i.test(
        folded,
      )
    ) {
      const unread = this.list(sessionId, true);
      const actionItems = unread.filter((n) => n.requiresAction || n.priority === "urgent");
      if (unread.length === 0) {
        return {
          intent: "notifications_list",
          reply: isTwi
            ? "Wonni notification foforɔ biara seesei. Biribiara ayɛ yie."
            : "You have no unread notifications or pending actions right now.",
          slots: { notifications: [], action_count: 0 },
        };
      }
      const summary = unread
        .slice(0, 4)
        .map(
          (n, i) =>
            `${i + 1}, ${n.title}${n.requiresAction ? " (needs action)" : ""}`,
        )
        .join("; ");
      return {
        intent: "notifications_list",
        reply: isTwi
          ? `Wowɔ notifications ${unread.length}${actionItems.length > 0 ? ` (${actionItems.length} hia wo mmuae)` : ""}: ${summary}.`
          : `You have ${unread.length} unread notification(s)${actionItems.length > 0 ? `, including ${actionItems.length} needing your response` : ""}: ${summary}.`,
        slots: {
          notifications: unread.slice(0, 10),
          unread_count: unread.length,
          action_count: actionItems.length,
        },
      };
    }

    return null;
  }
}
