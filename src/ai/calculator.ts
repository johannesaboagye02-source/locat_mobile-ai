/**
 * Safe, zero-eval local arithmetic, farm revenue/profit, percentage,
 * and agricultural unit conversion engine.
 */

import { extractCrop, extractNumbers, normalizeText } from "./nlp.js";

export interface CalcResult {
  reply: string;
  value: number;
  expression: string;
  unit?: string;
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return String(value);
  if (Math.abs(value - Math.round(value)) < 1e-9) {
    return Math.round(value).toLocaleString("en-US");
  }
  return Number(value.toFixed(2)).toLocaleString("en-US");
}

/**
 * Recursive-descent safe arithmetic parser supporting + - * / ( ) and decimals.
 */
function evaluateArithmetic(expr: string): number | null {
  const cleaned = expr
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/\bx\b/gi, "*")
    .replace(/\btimes\b|\bmultiplied by\b/gi, "*")
    .replace(/\bdivided by\b|\bover\b/gi, "/")
    .replace(/\bplus\b/gi, "+")
    .replace(/\bminus\b/gi, "-")
    .replace(/,/g, "")
    .replace(/[^\d.+\-*/()\s]/g, "")
    .trim();

  if (!cleaned || !/\d/.test(cleaned) || !/[+\-*/]/.test(cleaned)) {
    return null;
  }

  let pos = 0;
  const skipWs = (): void => {
    while (pos < cleaned.length && /\s/.test(cleaned[pos])) pos += 1;
  };

  const parseExpr = (): number | null => {
    let left = parseTerm();
    if (left === null) return null;
    while (true) {
      skipWs();
      const ch = cleaned[pos];
      if (ch === "+" || ch === "-") {
        pos += 1;
        const right = parseTerm();
        if (right === null) return null;
        left = ch === "+" ? left + right : left - right;
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number | null => {
    let left = parseFactor();
    if (left === null) return null;
    while (true) {
      skipWs();
      const ch = cleaned[pos];
      if (ch === "*" || ch === "/") {
        pos += 1;
        const right = parseFactor();
        if (right === null) return null;
        if (ch === "/") {
          if (Math.abs(right) < 1e-12) return null;
          left /= right;
        } else {
          left *= right;
        }
      } else {
        break;
      }
    }
    return left;
  };

  const parseFactor = (): number | null => {
    skipWs();
    if (pos >= cleaned.length) return null;
    if (cleaned[pos] === "(") {
      pos += 1;
      const val = parseExpr();
      skipWs();
      if (cleaned[pos] !== ")") return null;
      pos += 1;
      return val;
    }
    if (cleaned[pos] === "-") {
      pos += 1;
      const val = parseFactor();
      return val === null ? null : -val;
    }
    if (cleaned[pos] === "+") {
      pos += 1;
      return parseFactor();
    }
    const start = pos;
    let sawDot = false;
    while (pos < cleaned.length) {
      const ch = cleaned[pos];
      if (ch >= "0" && ch <= "9") {
        pos += 1;
      } else if (ch === "." && !sawDot) {
        sawDot = true;
        pos += 1;
      } else {
        break;
      }
    }
    if (pos === start) return null;
    const num = Number.parseFloat(cleaned.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  };

  const value = parseExpr();
  skipWs();
  if (value === null || pos !== cleaned.length || !Number.isFinite(value)) {
    return null;
  }
  return value;
}

const GHANA_BAG_KG: Record<string, { kg: number; label: string }> = {
  Maize: { kg: 100, label: "100 kg standard maize bag" },
  Rice: { kg: 50, label: "50 kg rice bag" },
  Cowpea: { kg: 109, label: "109 kg cowpea bag" },
  Cocoa: { kg: 64, label: "64 kg cocoa bag" },
  Groundnut: { kg: 82, label: "82 kg groundnut bag" },
  Onion: { kg: 73, label: "73 kg onion bag" },
  Tomato: { kg: 52, label: "52 kg tomato crate" },
};

export function tryCalculate(text: string, language: string): CalcResult | null {
  const isTwi = language === "tw";
  const folded = normalizeText(text, true);

  // 0a. Break-even price calculator: "spent 2000 on 40 bags, what is my break-even price?"
  if (/\b(?:break[\s-]?even|minimum price|lowest price)\b/i.test(folded)) {
    const nums = extractNumbers(text);
    if (nums.length >= 2) {
      const a = nums[0].value;
      const b = nums[1].value;
      // Treat the larger number or currency-marked number as total cost
      const cost = nums[0].isCurrencyHint
        ? a
        : nums[1].isCurrencyHint
          ? b
          : Math.max(a, b);
      const qty = cost === a ? b : a;
      if (qty > 0) {
        const breakEven = cost / qty;
        return {
          value: Number(breakEven.toFixed(2)),
          expression: `${cost} / ${qty}`,
          unit: "cedis",
          reply: isTwi
            ? `Sɛ wosɛe cedis ${formatNumber(cost)} wɔ ${formatNumber(qty)} ho a, ɛsɛ sɛ wotɔn baako anyɛ yie koraa cedis ${formatNumber(breakEven)} na woammɔ ka (break-even).`
            : `With ${formatNumber(cost)} cedis spent across ${formatNumber(qty)} units, your break-even price is ${formatNumber(breakEven)} cedis per unit. Price above this to earn a profit.`,
        };
      }
    }
  }

  // 0b. Transport cost per unit: "transport is 600 cedis for 30 bags"
  const transportMatch = folded.match(
    /(?:transport|lorry|truck|freight|shipping|delivery).*?(?:gh₵|ghc|₵|¢|cedis?)?\s*(\d+(?:\.\d+)?)\s*(?:cedis?|ghc)?\s*(?:for|across|on|per)\s*(\d+(?:\.\d+)?)\s*(?:bags?|crates?|sacks?|baskets?|boxes?|units?)?/i,
  );
  if (transportMatch) {
    const cost = Number.parseFloat(transportMatch[1]);
    const qty = Number.parseFloat(transportMatch[2]);
    if (cost > 0 && qty > 0) {
      const perUnit = cost / qty;
      return {
        value: Number(perUnit.toFixed(2)),
        expression: `${cost} / ${qty}`,
        unit: "cedis",
        reply: isTwi
          ? `Akwantuo sika cedis ${formatNumber(cost)} ma ${formatNumber(qty)} no yɛ cedis ${formatNumber(perUnit)} ma baako biara.`
          : `Transport of ${formatNumber(cost)} cedis across ${formatNumber(qty)} units adds ${formatNumber(perUnit)} cedis per unit to your cost.`,
      };
    }
  }

  // 0c. Plant population / seed rate per acre or hectare
  const popMatch = folded.match(
    /(?:how many (?:[a-z]+\s+){0,2}(?:plants|stands|hills|trees)|plant population|spacing for|how much (?:[a-z]+\s+){0,2}seed)\b.*?(\d+(?:\.\d+)?)\s*(acres?|hectares?|ha)\b/i,
  );
  if (popMatch) {
    const areaVal = Number.parseFloat(popMatch[1]);
    const isHa = /^h/i.test(popMatch[2]);
    const hectares = isHa ? areaVal : areaVal * 0.404686;
    const crop = extractCrop(text);
    const cropDensityPerHa: Record<string, { plants: number; seedEn: string; seedTw: string }> = {
      Maize: { plants: 31250, seedEn: "about 8–10 kg seed/acre (20–25 kg/ha)", seedTw: "bɛyɛ 8–10 kg aba/acre" },
      Tomato: { plants: 20000, seedEn: "about 100–150 g nursery seed/acre", seedTw: "bɛyɛ 100–150 g aba/acre" },
      Cassava: { plants: 10000, seedEn: "about 4,000 cuttings/acre (1m × 1m)", seedTw: "bɛyɛ nnua 4,000/acre" },
      Yam: { plants: 10000, seedEn: "about 4,000 setts/acre (1m × 1m mounds)", seedTw: "bɛyɛ setts 4,000/acre" },
      Plantain: { plants: 1111, seedEn: "about 450 suckers/acre (3m × 3m)", seedTw: "bɛyɛ mma 450/acre" },
      Pepper: { plants: 25000, seedEn: "about 150–250 g nursery seed/acre", seedTw: "bɛyɛ 150–250 g aba/acre" },
      Cowpea: { plants: 83000, seedEn: "about 8–10 kg seed/acre", seedTw: "bɛyɛ 8–10 kg aba/acre" },
      Groundnut: { plants: 111000, seedEn: "about 25–30 kg shelled seed/acre", seedTw: "bɛyɛ 25–30 kg aba/acre" },
      Cocoa: { plants: 1111, seedEn: "about 450 seedlings/acre (3m × 3m)", seedTw: "bɛyɛ nnua 450/acre" },
      Watermelon: { plants: 5000, seedEn: "about 400–600 g seed/acre", seedTw: "bɛyɛ 400–600 g aba/acre" },
      Cabbage: { plants: 28000, seedEn: "about 120–150 g nursery seed/acre", seedTw: "bɛyɛ 120–150 g aba/acre" },
    };
    if (crop && cropDensityPerHa[crop]) {
      const info = cropDensityPerHa[crop];
      const totalPlants = Math.round(info.plants * hectares);
      return {
        value: totalPlants,
        expression: `${areaVal} ${popMatch[2]} (${crop})`,
        unit: "plants",
        reply: isTwi
          ? `${crop} wɔ ${formatNumber(areaVal)} ${popMatch[2]} so gye bɛyɛ nnua ${formatNumber(totalPlants)} (${info.seedTw}).`
          : `For ${formatNumber(areaVal)} ${popMatch[2]} of ${crop}, plan for roughly ${formatNumber(totalPlants)} stands/plants (${info.seedEn}).`,
      };
    }
  }

  // 0d. Multi-item basket total: "10 bags maize at 150 and 5 crates tomato at 80"
  const basketMatches = Array.from(
    folded.matchAll(
      /(\d+(?:\.\d+)?)\s*(?:bags?|crates?|sacks?|baskets?|boxes?|bowls?|units?|kg|nkotokuo|adaka)?\s*(?:of\s+)?([a-z\s]{0,18}?)\s*(?:at|@|for)\s*(?:gh₵|ghc|₵|¢|cedis?\s*)?(\d+(?:\.\d+)?)\s*(?:cedis?|ghc|each)?/gi,
    ),
  );
  if (
    basketMatches.length >= 2 &&
    !/^(?:sell|list|post|publish|ton|meton)\b/i.test(folded)
  ) {
    let grandTotal = 0;
    const parts: string[] = [];
    for (const m of basketMatches) {
      const qty = Number.parseFloat(m[1]);
      const itemLabel = m[2].trim();
      const price = Number.parseFloat(m[3]);
      if (!Number.isFinite(qty) || !Number.isFinite(price)) continue;
      const sub = qty * price;
      grandTotal += sub;
      parts.push(`${formatNumber(qty)}${itemLabel ? ` ${itemLabel}` : ""} × ${formatNumber(price)} = ${formatNumber(sub)}`);
    }
    if (parts.length >= 2) {
      return {
        value: Number(grandTotal.toFixed(2)),
        expression: parts.join(" + "),
        unit: "cedis",
        reply: isTwi
          ? `Ne nyinaa (basket): ${parts.join("; ")}. Total: cedis ${formatNumber(grandTotal)}.`
          : `Breakdown: ${parts.join("; ")}. Grand total: ${formatNumber(grandTotal)} cedis.`,
      };
    }
  }

  // 1. Unit conversions: acres <-> hectares, acres <-> sqm, kg <-> bags
  const acreToHa = folded.match(
    /(\d+(?:\.\d+)?)\s*acres?\s*(?:to|in|into|=)\s*(?:hectares?|ha)\b/i,
  );
  if (acreToHa) {
    const acres = Number.parseFloat(acreToHa[1]);
    const ha = acres * 0.404686;
    return {
      value: Number(ha.toFixed(3)),
      expression: `${acres} acres -> hectares`,
      unit: "hectares",
      reply: isTwi
        ? `Acres ${formatNumber(acres)} yɛ bɛyɛ hectares ${formatNumber(ha)}.`
        : `${formatNumber(acres)} acres is about ${formatNumber(ha)} hectares.`,
    };
  }

  const haToAcre = folded.match(
    /(\d+(?:\.\d+)?)\s*(?:hectares?|ha)\s*(?:to|in|into|=)\s*acres?\b/i,
  );
  if (haToAcre) {
    const ha = Number.parseFloat(haToAcre[1]);
    const acres = ha * 2.47105;
    return {
      value: Number(acres.toFixed(2)),
      expression: `${ha} hectares -> acres`,
      unit: "acres",
      reply: isTwi
        ? `Hectares ${formatNumber(ha)} yɛ bɛyɛ acres ${formatNumber(acres)}.`
        : `${formatNumber(ha)} hectares is about ${formatNumber(acres)} acres.`,
    };
  }

  const bagsToKg = folded.match(
    /(\d+(?:\.\d+)?)\s*(?:bags?|crates?)\s*(?:of\s+([a-z]+)\s*)?(?:to|in|into|=)\s*(?:kg|kilos?|kilograms?)\b/i,
  );
  if (bagsToKg) {
    const count = Number.parseFloat(bagsToKg[1]);
    const crop = extractCrop(text) ?? "Maize";
    const info = GHANA_BAG_KG[crop] ?? GHANA_BAG_KG.Maize;
    const kg = count * info.kg;
    return {
      value: kg,
      expression: `${count} × ${info.kg} kg`,
      unit: "kg",
      reply: isTwi
        ? `${crop} nkotokuo ${formatNumber(count)} yɛ bɛyɛ ${formatNumber(kg)} kg (${info.label}).`
        : `${formatNumber(count)} ${crop.toLowerCase()} units is roughly ${formatNumber(kg)} kg using a ${info.label}.`,
    };
  }

  const kgToBags = folded.match(
    /(\d+(?:\.\d+)?)\s*(?:kg|kilos?|kilograms?)\s*(?:of\s+([a-z]+)\s*)?(?:to|in|into|=)\s*(?:bags?|crates?)\b/i,
  );
  if (kgToBags) {
    const kg = Number.parseFloat(kgToBags[1]);
    const crop = extractCrop(text) ?? "Maize";
    const info = GHANA_BAG_KG[crop] ?? GHANA_BAG_KG.Maize;
    const bags = kg / info.kg;
    return {
      value: Number(bags.toFixed(2)),
      expression: `${kg} / ${info.kg}`,
      unit: "bags",
      reply: isTwi
        ? `${formatNumber(kg)} kg ${crop} yɛ bɛyɛ ${formatNumber(bags)} (${info.label}).`
        : `${formatNumber(kg)} kg of ${crop.toLowerCase()} is about ${formatNumber(bags)} units based on a ${info.label}.`,
    };
  }

  // 2. Profit / loss / margin calculation
  const profitMatch = folded.match(
    /(?:cost|spent|bought(?:\s+for)?)\s*(?:gh₵|ghc|₵|¢|cedis?)?\s*(\d+(?:\.\d+)?).*?(?:revenue|sales|sold(?:\s+for)?|earned|got)\s*(?:gh₵|ghc|₵|¢|cedis?)?\s*(\d+(?:\.\d+)?)/i,
  );
  const revenueFirstMatch = folded.match(
    /(?:revenue|sales|sold(?:\s+for)?|earned)\s*(?:gh₵|ghc|₵|¢|cedis?)?\s*(\d+(?:\.\d+)?).*?(?:cost|spent|bought(?:\s+for)?)\s*(?:gh₵|ghc|₵|¢|cedis?)?\s*(\d+(?:\.\d+)?)/i,
  );
  if (profitMatch || revenueFirstMatch) {
    const cost = profitMatch
      ? Number.parseFloat(profitMatch[1])
      : Number.parseFloat(revenueFirstMatch![2]);
    const revenue = profitMatch
      ? Number.parseFloat(profitMatch[2])
      : Number.parseFloat(revenueFirstMatch![1]);
    const profit = revenue - cost;
    const margin = revenue > 0 ? (profit / revenue) * 100 : 0;
    const label = profit >= 0 ? "profit" : "loss";
    return {
      value: Number(profit.toFixed(2)),
      expression: `${revenue} - ${cost}`,
      unit: "cedis",
      reply: isTwi
        ? `Wo ${profit >= 0 ? "mfasoɔ" : "ka"} yɛ cedis ${formatNumber(Math.abs(profit))} (${formatNumber(Math.abs(margin))}% margin).`
        : `Your ${label} is ${formatNumber(Math.abs(profit))} cedis (${formatNumber(Math.abs(margin))}% of revenue).`,
    };
  }

  // 3. Percentage: "15% of 800", "1000 minus 10%"
  const pctOf = text.match(/(\d+(?:\.\d+)?)\s*%\s*of\s*(?:gh₵|ghc|₵|¢)?\s*(\d+(?:\.\d+)?)/i);
  if (pctOf) {
    const pct = Number.parseFloat(pctOf[1]);
    const base = Number.parseFloat(pctOf[2]);
    const val = (pct / 100) * base;
    return {
      value: Number(val.toFixed(2)),
      expression: `${pct}% of ${base}`,
      reply: isTwi
        ? `${pct}% firi ${formatNumber(base)} mu yɛ ${formatNumber(val)}.`
        : `${pct}% of ${formatNumber(base)} is ${formatNumber(val)}.`,
    };
  }

  const pctAdjust = text.match(
    /(\d+(?:\.\d+)?)\s*(plus|\+|minus|-)\s*(\d+(?:\.\d+)?)\s*%/i,
  );
  if (pctAdjust) {
    const base = Number.parseFloat(pctAdjust[1]);
    const op = pctAdjust[2] === "+" || pctAdjust[2].toLowerCase() === "plus" ? 1 : -1;
    const pct = Number.parseFloat(pctAdjust[3]);
    const val = base * (1 + (op * pct) / 100);
    return {
      value: Number(val.toFixed(2)),
      expression: `${base} ${op > 0 ? "+" : "-"} ${pct}%`,
      reply: isTwi
        ? `Ne nyinaa yɛ ${formatNumber(val)}.`
        : `That comes to ${formatNumber(val)}.`,
    };
  }

  // 4. Natural farm revenue calculation: "45 bags at 50 cedis", "total for 12 crates of tomato at 80"
  const revMatch = folded.match(
    /(\d+(?:\.\d+)?)\s*(?:bags?|crates?|sacks?|baskets?|boxes?|bowls?|units?|bunches?|tubers?|kg|nkotokuo|adaka)?\s*(?:of\s+[a-z\s]{1,20}?)?\s*(?:at|@|for|each at|baako ye)\s*(?:gh₵|gh¢|ghc|₵|¢|cedis?\s*)?(\d+(?:\.\d+)?)\s*(?:cedis?|ghc|each|per)?/i,
  );
  if (
    revMatch &&
    !/^(?:sell|list|post|publish|tɔn|ton|metɔn|meton|change|update|make it)\b/i.test(
      folded,
    )
  ) {
    const qty = Number.parseFloat(revMatch[1]);
    const price = Number.parseFloat(revMatch[2]);
    if (Number.isFinite(qty) && Number.isFinite(price)) {
      const total = qty * price;
      return {
        value: Number(total.toFixed(2)),
        expression: `${formatNumber(qty)} × ${formatNumber(price)}`,
        unit: "cedis",
        reply: isTwi
          ? `${formatNumber(qty)} a baako yɛ cedis ${formatNumber(price)} yɛ cedis ${formatNumber(total)}.`
          : `${formatNumber(qty)} at ${formatNumber(price)} cedis each totals ${formatNumber(total)} cedis.`,
      };
    }
  }

  // 5. Explicit arithmetic expressions: "45 * 50", "how much is 12 times 80", "100 + 250 / 2"
  const mathTrigger =
    /(?:\d+\s*(?:\*|×|÷|\/|\+|-|x|times|multiplied by|plus|minus|divided by)\s*\d+)/i.test(
      text,
    );
  if (mathTrigger) {
    const exprResult = evaluateArithmetic(text);
    if (exprResult !== null) {
      return {
        value: Number(exprResult.toFixed(4)),
        expression: text.trim(),
        reply: isTwi
          ? `Mmuaeɛ no yɛ ${formatNumber(exprResult)}.`
          : `The answer is ${formatNumber(exprResult)}.`,
      };
    }
  }

  // 6. Compound-word multiplication: "calculate twenty five times four"
  if (/\b(?:times|multiplied by|plus|minus|divided by)\b/i.test(folded)) {
    const parts = folded.split(/\b(times|multiplied by|plus|minus|divided by)\b/i);
    if (parts.length === 3) {
      const aNums = extractNumbers(parts[0]);
      const bNums = extractNumbers(parts[2]);
      if (aNums.length === 1 && bNums.length === 1) {
        const a = aNums[0].value;
        const b = bNums[0].value;
        const op = parts[1].toLowerCase();
        let val: number | null = null;
        let sym = "*";
        if (op.includes("times") || op.includes("multiplied")) {
          val = a * b;
          sym = "×";
        } else if (op === "plus") {
          val = a + b;
          sym = "+";
        } else if (op === "minus") {
          val = a - b;
          sym = "-";
        } else if (op.includes("divided") && Math.abs(b) > 1e-12) {
          val = a / b;
          sym = "÷";
        }
        if (val !== null) {
          return {
            value: Number(val.toFixed(4)),
            expression: `${a} ${sym} ${b}`,
            reply: isTwi
              ? `${formatNumber(a)} ${sym} ${formatNumber(b)} yɛ ${formatNumber(val)}.`
              : `${formatNumber(a)} ${sym} ${formatNumber(b)} equals ${formatNumber(val)}.`,
          };
        }
      }
    }
  }

  return null;
}
