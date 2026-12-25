/**
 * Persistent personal buyer-quote & market price trend tracker.
 *
 * Strictly records ONLY real quotes logged by the user (never invents fake
 * market prices). Calculates latest, min, max, average, % difference vs avg,
 * and direction ("rising" | "falling" | "steady").
 */

import { extractCrop, extractPrimaryNumber, normalizeText } from "./nlp.js";

export interface PriceQuote {
  id: number;
  crop: string;
  price: number;
  unit: string;
  market: string;
  loggedAt: string;
}

export interface PriceTrend {
  crop: string;
  count: number;
  latest: PriceQuote;
  average: number;
  min: number;
  max: number;
  deltaPercent: number;
  direction: "rising" | "falling" | "steady";
}

const MAX_QUOTES_PER_SESSION = 120;

export class PriceTracker {
  private readonly store = new Map<string, PriceQuote[]>();
  private nextId = 1;
  private onChange?: () => void;

  setOnChange(cb: () => void): void {
    this.onChange = cb;
  }

  exportState(): Record<string, unknown> {
    const sessions: Record<string, PriceQuote[]> = {};
    for (const [sid, list] of this.store.entries()) {
      sessions[sid] = list;
    }
    return { nextId: this.nextId, sessions };
  }

  importState(raw?: Record<string, unknown>): void {
    if (!raw) return;
    if (typeof raw.nextId === "number" && raw.nextId > this.nextId) {
      this.nextId = raw.nextId;
    }
    const sessions = raw.sessions;
    if (sessions && typeof sessions === "object" && !Array.isArray(sessions)) {
      for (const [sid, items] of Object.entries(sessions)) {
        if (Array.isArray(items)) {
          this.store.set(sid, items.slice(0, MAX_QUOTES_PER_SESSION) as PriceQuote[]);
        }
      }
    }
  }

  clearSession(sessionId: string): void {
    this.store.delete(sessionId);
    this.onChange?.();
  }

  private getList(sessionId: string): PriceQuote[] {
    let list = this.store.get(sessionId);
    if (!list) {
      list = [];
      this.store.set(sessionId, list);
    }
    return list;
  }

  logQuote(
    sessionId: string,
    input: { crop: string; price: number; unit?: string; market?: string },
  ): PriceQuote {
    const list = this.getList(sessionId);
    const quote: PriceQuote = {
      id: this.nextId++,
      crop: input.crop.trim().slice(0, 40),
      price: Number(input.price.toFixed(2)),
      unit: (input.unit || "unit").trim().slice(0, 24),
      market: (input.market || "local market").trim().slice(0, 48),
      loggedAt: new Date().toISOString(),
    };
    list.push(quote);
    if (list.length > MAX_QUOTES_PER_SESSION) {
      list.splice(0, list.length - MAX_QUOTES_PER_SESSION);
    }
    this.onChange?.();
    return quote;
  }

  listQuotes(sessionId: string, cropFilter?: string): PriceQuote[] {
    const list = this.getList(sessionId);
    if (!cropFilter) return [...list];
    const target = cropFilter.trim().toLowerCase();
    return list.filter((q) => q.crop.toLowerCase() === target);
  }

  getTrend(sessionId: string, crop: string): PriceTrend | null {
    const items = this.listQuotes(sessionId, crop);
    if (items.length === 0) return null;
    const latest = items[items.length - 1];
    const prices = items.map((i) => i.price);
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const average = Number(
      (prices.reduce((sum, p) => sum + p, 0) / prices.length).toFixed(2),
    );
    const prevSlice = items.slice(0, -1);
    const baseline =
      prevSlice.length > 0
        ? prevSlice.reduce((sum, q) => sum + q.price, 0) / prevSlice.length
        : latest.price;
    const deltaPercent =
      baseline > 0 ? Number((((latest.price - baseline) / baseline) * 100).toFixed(1)) : 0;
    const direction: PriceTrend["direction"] =
      items.length < 2 || Math.abs(deltaPercent) < 2
        ? "steady"
        : deltaPercent > 0
          ? "rising"
          : "falling";

    return {
      crop: latest.crop,
      count: items.length,
      latest,
      average,
      min,
      max,
      deltaPercent,
      direction,
    };
  }

  tryHandleCommand(
    sessionId: string,
    text: string,
    language: string,
  ): { intent: string; reply: string; slots: Record<string, unknown> } | null {
    const cleaned = (text || "").trim();
    const folded = normalizeText(cleaned, true);
    const isTwi = language === "tw";

    // Log a real buyer quote ("log price: tomato 55 cedis at Makola", "record maize price 400 at Techiman")
    const logMatch = cleaned.match(
      /^(?:please\s+)?(?:log|record|save)\s+(?:a\s+)?(?:market\s+|buyer\s+)?(?:price|quote)[:\s]+(.+)$/i,
    );
    if (logMatch) {
      const rest = logMatch[1];
      const crop = extractCrop(rest);
      const price = extractPrimaryNumber(rest);
      if (!crop || price === null || price <= 0) {
        return {
          intent: "price_log",
          reply: isTwi
            ? "Mesrɛ wo ka crop ne price no, te sɛ: 'log price: tomato 55 cedis at Makola'."
            : "Please include a crop and positive price, like: 'log price: tomato 55 cedis at Makola'.",
          slots: {},
        };
      }
      const marketMatch = rest.match(/\b(?:at|in)\s+([A-Z][a-zA-Z\- ]{2,30})(?:[.!]|$)/i);
      const unitMatch = rest.match(/\b(?:per|a)\s+(bag|crate|basket|bowl|olonka|kg|bunch|tuber|unit)\b/i);
      const quote = this.logQuote(sessionId, {
        crop,
        price,
        unit: unitMatch?.[1]?.toLowerCase() ?? "unit",
        market: marketMatch?.[1]?.trim() ?? "local market",
      });
      const trend = this.getTrend(sessionId, crop);
      return {
        intent: "price_log",
        reply: isTwi
          ? `Yoo, makora ${quote.crop} boɔ: GH₵${quote.price} per ${quote.unit} wɔ ${quote.market}.${trend && trend.count >= 2 ? ` Average yɛ GH₵${trend.average} (${trend.direction}).` : ""}`
          : `Saved your ${quote.crop} quote: ${quote.price} cedis per ${quote.unit} at ${quote.market}.${trend && trend.count >= 2 ? ` Your logged average is ${trend.average} cedis (${trend.direction}).` : ""}`,
        slots: { quote, trend },
      };
    }

    // Evaluate whether an offered price is good vs user's logged average
    const compareMatch = cleaned.match(
      /\bis\s+(?:gh₵|gh¢|ghc|₵|¢)?\s*(\d+(?:\.\d+)?)\s*(?:cedis?|ghc)?\s+(?:a\s+)?(?:good|fair|high|low|better).*\b/i,
    );
    if (compareMatch) {
      const offer = Number.parseFloat(compareMatch[1]);
      const crop = extractCrop(cleaned);
      if (crop && Number.isFinite(offer) && offer > 0) {
        const trend = this.getTrend(sessionId, crop);
        if (!trend) {
          return {
            intent: "price_trend",
            reply: isTwi
              ? `Mennya nni ${crop} price quotes wɔ wo history mu ɛ. Fa 'log price: ${crop} ...' na hyɛ aseɛ.`
              : `You have not logged any ${crop} quotes yet. Say 'log price: ${crop} 50 cedis at Makola' to start tracking real trends.`,
            slots: { crop },
          };
        }
        const diff = Number((((offer - trend.average) / trend.average) * 100).toFixed(1));
        const verdict =
          diff >= 5
            ? isTwi
              ? `Ɛyɛ boɔ pa! Ɛkyɛn wo average (${trend.average}) bɛyɛ ${diff}%.`
              : `Good offer! That is ${diff}% above your logged average of ${trend.average} cedis.`
            : diff <= -5
              ? isTwi
                ? `Ɛba fam kakra! Ɛwɔ wo average (${trend.average}) ase bɛyɛ ${Math.abs(diff)}%.`
                : `Below your average: that is ${Math.abs(diff)}% lower than your logged average of ${trend.average} cedis.`
              : isTwi
                ? `Ɛte sɛ wo average pɛpɛɛpɛ (GH₵${trend.average}).`
                : `Right around your logged average of ${trend.average} cedis.`;
        return {
          intent: "price_trend",
          reply: verdict,
          slots: { offer, trend, diff_percent: diff },
        };
      }
    }

    // Price trend / price history query
    if (
      /\b(?:price trend|price history|my quotes|logged prices|average price|better than last)\b/i.test(
        folded,
      )
    ) {
      const crop = extractCrop(cleaned);
      if (crop) {
        const trend = this.getTrend(sessionId, crop);
        if (!trend) {
          return {
            intent: "price_trend",
            reply: isTwi
              ? `Mennya nni ${crop} price history biara. Ka sɛ 'log price: ${crop} 50 at Kumasi'.`
              : `No saved quotes for ${crop} yet. Say 'log price: ${crop} 50 cedis at Kumasi' to track trends.`,
            slots: { crop },
          };
        }
        return {
          intent: "price_trend",
          reply: isTwi
            ? `${trend.crop} trend (quotes ${trend.count}): latest yɛ GH₵${trend.latest.price} wɔ ${trend.latest.market}, average yɛ GH₵${trend.average}, range GH₵${trend.min} kɔsi GH₵${trend.max} (${trend.direction}).`
            : `${trend.crop} trend across ${trend.count} logged quote(s): latest ${trend.latest.price} cedis at ${trend.latest.market}, average ${trend.average}, range ${trend.min} to ${trend.max} (${trend.direction}).`,
          slots: { trend },
        };
      }

      const all = this.listQuotes(sessionId);
      if (all.length === 0) {
        return {
          intent: "price_trend",
          reply: isTwi
            ? "Wonnya nnkoraa buyer quote biara. Ka sɛ 'log price: tomato 55 cedis at Makola'."
            : "No price quotes logged yet. Say 'log price: tomato 55 cedis at Makola' anytime.",
          slots: { quotes: [] },
        };
      }
      const uniqueCrops = Array.from(new Set(all.map((q) => q.crop)));
      const lines = uniqueCrops
        .slice(0, 4)
        .map((c) => {
          const t = this.getTrend(sessionId, c)!;
          return `${c}: avg ${t.average} (${t.direction})`;
        })
        .join("; ");
      return {
        intent: "price_trend",
        reply: isTwi
          ? `Wo price history (${all.length} quotes): ${lines}.`
          : `Your logged price summary (${all.length} quotes): ${lines}.`,
        slots: { quotes: all.slice(-10) },
      };
    }

    return null;
  }
}
