/**
 * Fast, zero-dependency local NLU utilities for English & Asante Twi.
 * Provides Unicode-safe normalization, typo-tolerant fuzzy matching,
 * compound English/Twi number parsing, multi-slot extraction, negation
 * detection, and speech-act (execute vs. answer) scoring.
 */

import {
  type CandidateItem,
  buildCandidateSpans,
  computeWordSimilarity,
  rankClosestMatches,
} from "./fuzzy.js";

export interface ExtractedSlots {
  crop?: string;
  quantity?: number;
  price?: number;
  unit?: string;
}

const ASCII_DIACRITICS_MAP: Record<string, string> = {
  "ɛ": "e",
  "ɔ": "o",
  "Ɛ": "e",
  "Ɔ": "o",
};

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Normalize text for matching while optionally folding Ghanaian vowels (ɛ->e, ɔ->o).
 */
export function normalizeText(text: string, foldGhanaVowels = false): string {
  let out = (text || "").toLowerCase().trim();
  if (foldGhanaVowels) {
    out = out.replace(/[ɛɔƐƆ]/g, (ch) => ASCII_DIACRITICS_MAP[ch] ?? ch);
  }
  return out
    .replace(/['’`]/g, "")
    .replace(/[^\p{L}\p{N}\s.₵¢%+\-*/×÷=?]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function tokenize(text: string, foldGhanaVowels = true): string[] {
  const cleaned = normalizeText(text, foldGhanaVowels)
    .replace(/[?=%+\-*/×÷₵¢]/g, " ")
    .replace(/\.(?!\d)/g, " ");
  return cleaned.split(/\s+/).filter(Boolean);
}

export function hasUnicodeWordMatch(text: string, phrase: string): boolean {
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_])${escapeRegExp(phrase)}(?![\\p{L}\\p{N}_])`,
    "iu",
  );
  return pattern.test(text);
}

/**
 * Damerau-Levenshtein distance with early exit threshold for sub-ms fuzzy matching.
 */
export function editDistance(a: string, b: string, maxDist = 2): number {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > maxDist) return maxDist + 1;
  if (a === b) return 0;
  if (la === 0) return lb;
  if (lb === 0) return la;

  const dp: number[][] = Array.from({ length: la + 1 }, () =>
    new Array<number>(lb + 1).fill(0),
  );
  for (let i = 0; i <= la; i += 1) dp[i][0] = i;
  for (let j = 0; j <= lb; j += 1) dp[0][j] = j;

  for (let i = 1; i <= la; i += 1) {
    let rowMin = maxDist + 1;
    for (let j = 1; j <= lb; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost,
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }
  return dp[la][lb];
}

/**
 * Check exact phrase match first, then typo-tolerant single-word match.
 */
export function fuzzyMatchToken(
  token: string,
  candidate: string,
  maxDistOverride?: number,
): boolean {
  if (token === candidate) return true;
  const minLen = Math.min(token.length, candidate.length);
  if (minLen < 4) return false;
  const maxDist = maxDistOverride ?? (candidate.length >= 7 ? 2 : 1);
  return editDistance(token, candidate, maxDist) <= maxDist;
}

// ---------------------------------------------------------------------------
// Compound Number Parsing (English + Asante Twi + Currency)
// ---------------------------------------------------------------------------

const EN_SMALL: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  dozen: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fourty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const EN_SCALES: Record<string, number> = {
  hundred: 100,
  thousand: 1000,
};

const TWI_SMALL: Record<string, number> = {
  hwee: 0,
  baako: 1,
  koro: 1,
  mmienu: 2,
  mienu: 2,
  abien: 2,
  mmiensa: 3,
  miensa: 3,
  abiesa: 3,
  nnan: 4,
  anan: 4,
  nnum: 5,
  enum: 5,
  anum: 5,
  nsia: 6,
  esia: 6,
  nson: 7,
  eson: 7,
  nwotwe: 8,
  awotwe: 8,
  nkron: 9,
  akron: 9,
  edu: 10,
  du: 10,
  dubaako: 11,
  dummienu: 12,
  dummiensa: 13,
  dunan: 14,
  dunum: 15,
  dusia: 16,
  duson: 17,
  dunwotwe: 18,
  dunkron: 19,
  aduonu: 20,
  aduasa: 30,
  aduanan: 40,
  aduonum: 50,
  aduosia: 60,
  aduoson: 70,
  aduowotwe: 80,
  aduokron: 90,
};

const TWI_HUNDREDS: Record<string, number> = {
  oha: 100,
  ahannu: 200,
  ahansa: 300,
  ahanan: 400,
  ahanum: 500,
  ahansia: 600,
  ahanson: 700,
  ahanwotwe: 800,
  ahankron: 900,
  apem: 1000,
};

export interface ParsedNumberSpan {
  value: number;
  startIndex: number;
  endIndex: number;
  isCurrencyHint: boolean;
}

/**
 * Parse digits (including decimals and GH₵/¢ prefixes) and compound English/Twi
 * number phrases (e.g. "twenty five", "two hundred and fifty", "aduonu nnum").
 */
export function extractNumbers(text: string): ParsedNumberSpan[] {
  const results: ParsedNumberSpan[] = [];

  // 1. Numeric literals with optional currency prefix/suffix
  const digitRegex =
    /(?:(gh₵|gh¢|ghc|₵|¢|cedis?)\s*)?(\d+(?:\.\d+)?)(?:\s*(cedis?|ghc|₵|¢))?/giu;
  for (const match of text.matchAll(digitRegex)) {
    const rawVal = match[2];
    const value = Number.parseFloat(rawVal);
    if (!Number.isFinite(value)) continue;
    const startIndex = match.index ?? 0;
    const endIndex = startIndex + match[0].length;
    const isCurrencyHint = Boolean(match[1] || match[3]);
    results.push({ value, startIndex, endIndex, isCurrencyHint });
  }

  // 2. Spoken English & Twi word numbers
  const folded = normalizeText(text, true);
  const tokens = folded.split(/\s+/).filter(Boolean);
  let i = 0;
  let searchOffset = 0;

  while (i < tokens.length) {
    const tok = tokens[i];
    const hasEn = tok in EN_SMALL || tok in EN_SCALES;
    const hasTwi = tok in TWI_SMALL || tok in TWI_HUNDREDS;
    if (!hasEn && !hasTwi) {
      i += 1;
      continue;
    }

    let total = 0;
    let current = 0;
    let consumed = 0;
    let j = i;
    let sawValid = false;

    while (j < tokens.length) {
      const w = tokens[j];
      if ((w === "and" || w === "ne") && sawValid && j + 1 < tokens.length) {
        const next = tokens[j + 1];
        if (
          next in EN_SMALL ||
          next in EN_SCALES ||
          next in TWI_SMALL ||
          next in TWI_HUNDREDS
        ) {
          j += 1;
          consumed += 1;
          continue;
        }
        break;
      }

      if (w in EN_SMALL) {
        current += EN_SMALL[w];
        sawValid = true;
      } else if (w in EN_SCALES) {
        const scale = EN_SCALES[w];
        if (scale === 100) {
          current = (current === 0 ? 1 : current) * 100;
        } else {
          total += (current === 0 ? 1 : current) * scale;
          current = 0;
        }
        sawValid = true;
      } else if (w in TWI_SMALL) {
        current += TWI_SMALL[w];
        sawValid = true;
      } else if (w in TWI_HUNDREDS) {
        const hVal = TWI_HUNDREDS[w];
        if (hVal === 1000) {
          total += (current === 0 ? 1 : current) * 1000;
          current = 0;
        } else {
          current += hVal;
        }
        sawValid = true;
      } else {
        break;
      }
      j += 1;
      consumed += 1;
    }

    if (sawValid && consumed > 0) {
      const value = total + current;
      const phrase = tokens.slice(i, i + consumed).join(" ");
      const idx = folded.indexOf(phrase, searchOffset);
      const startIndex = idx >= 0 ? idx : searchOffset;
      const endIndex = startIndex + phrase.length;
      searchOffset = endIndex;

      // Avoid duplicating if the same numeric span was already captured by digits
      const overlaps = results.some(
        (r) =>
          Math.abs(r.value - value) < 1e-9 &&
          Math.abs(r.startIndex - startIndex) < 4,
      );
      if (!overlaps) {
        const after = tokens[i + consumed] ?? "";
        const before = i > 0 ? tokens[i - 1] : "";
        const isCurrencyHint =
          /^(cedi|cedis|ghc|sika)$/.test(after) ||
          /^(cedi|cedis|ghc|sika|gh₵|₵|¢)$/.test(before);
        results.push({ value, startIndex, endIndex, isCurrencyHint });
      }
      i += consumed;
    } else {
      i += 1;
    }
  }

  return results.sort((a, b) => a.startIndex - b.startIndex);
}

export function extractPrimaryNumber(text: string): number | null {
  const nums = extractNumbers(text);
  return nums.length > 0 ? nums[0].value : null;
}

// ---------------------------------------------------------------------------
// Crop Dictionary (18 Ghanaian Crops + Twi + Plurals + Common ASR Typos)
// ---------------------------------------------------------------------------

export const CROP_MAP: Record<string, string> = {
  tomato: "Tomato",
  tomatoes: "Tomato",
  tomatos: "Tomato",
  ntoosi: "Tomato",
  ntosi: "Tomato",
  tamato: "Tomato",
  maize: "Maize",
  corn: "Maize",
  aburo: "Maize",
  yam: "Yam",
  yams: "Yam",
  bayere: "Yam",
  bayerɛ: "Yam",
  cassava: "Cassava",
  casava: "Cassava",
  bankye: "Cassava",
  plantain: "Plantain",
  plantains: "Plantain",
  plantin: "Plantain",
  boodee: "Plantain",
  bɔɔdeɛ: "Plantain",
  borode: "Plantain",
  pepper: "Pepper",
  peppers: "Pepper",
  peper: "Pepper",
  mako: "Pepper",
  chili: "Pepper",
  chilli: "Pepper",
  onion: "Onion",
  onions: "Onion",
  onyon: "Onion",
  gyeene: "Onion",
  gyene: "Onion",
  rice: "Rice",
  emo: "Rice",
  ɛmo: "Rice",
  cowpea: "Cowpea",
  cowpeas: "Cowpea",
  beans: "Cowpea",
  bean: "Cowpea",
  adua: "Cowpea",
  cocoa: "Cocoa",
  kookoo: "Cocoa",
  koko: "Cocoa",
  groundnut: "Groundnut",
  groundnuts: "Groundnut",
  peanut: "Groundnut",
  peanuts: "Groundnut",
  nkate: "Groundnut",
  nkatiɛ: "Groundnut",
  okra: "Okra",
  okro: "Okra",
  nkruma: "Okra",
  "garden egg": "Garden Egg",
  "garden eggs": "Garden Egg",
  nyaadewa: "Garden Egg",
  nyadewa: "Garden Egg",
  ginger: "Ginger",
  akakadro: "Ginger",
  cabbage: "Cabbage",
  watermelon: "Watermelon",
  melon: "Watermelon",
  pineapple: "Pineapple",
  abrobe: "Pineapple",
  abrobɛ: "Pineapple",
  mango: "Mango",
  mangoes: "Mango",
  orange: "Orange",
  oranges: "Orange",
  ankaa: "Orange",
  soybean: "Soybean",
  soybeans: "Soybean",
  soya: "Soybean",
  sorghum: "Sorghum",
  "guinea corn": "Sorghum",
  millet: "Millet",
  "sweet potato": "Sweet Potato",
  "sweet potatoes": "Sweet Potato",
  cocoyam: "Cocoyam",
  taro: "Cocoyam",
  mankani: "Cocoyam",
  avocado: "Avocado",
  avocados: "Avocado",
  pear: "Avocado",
  paya: "Avocado",
  // Additional phonetic / ASR variants
  tomayto: "Tomato",
  tumato: "Tomato",
  ntusi: "Tomato",
  mayze: "Maize",
  meiz: "Maize",
  mays: "Maize",
  abro: "Maize",
  yarm: "Yam",
  bayre: "Yam",
  kasava: "Cassava",
  kassava: "Cassava",
  banche: "Cassava",
  banchi: "Cassava",
  planten: "Plantain",
  bode: "Plantain",
  bordeh: "Plantain",
  peppa: "Pepper",
  ginga: "Ginger",
  jinga: "Ginger",
  cabage: "Cabbage",
  kabage: "Cabbage",
  cabbaje: "Cabbage",
  pinaple: "Pineapple",
  pineaple: "Pineapple",
  melun: "Watermelon",
  soya_bean: "Soybean",
  milet: "Millet",
};

const SORTED_CROP_ENTRIES = Object.entries(CROP_MAP).sort(
  (a, b) => b[0].length - a[0].length,
);

const FUZZY_CROP_CANDIDATES = SORTED_CROP_ENTRIES.filter(
  ([alias]) => alias.length >= 5 && !alias.includes(" "),
);

const NON_CROP_FUZZY_WORDS = new Set([
  "plant", "plants", "planting", "planted", "planter", "water", "sweet", "fresh",
  "grain", "green", "brown", "black", "white", "yield", "field", "market", "price",
  "prices", "harvest", "season", "months", "april", "march", "about", "today",
  "money", "check", "where", "which", "would", "could", "should", "leaves", "leave",
  "roots", "stems", "fruit", "fruits", "spots", "worms", "pests", "scams", "notes",
  "sales", "costs", "spent", "total", "acres", "bags", "crates", "kilos", "hours",
]);

const CROP_EXTRACT_CACHE = new Map<string, string | null>();
const MAX_CROP_CACHE = 512;

export function extractCrop(text: string): string | null {
  const lower = (text || "").toLowerCase();
  const cached = CROP_EXTRACT_CACHE.get(lower);
  if (cached !== undefined) return cached;
  const result = computeExtractCrop(lower, text);
  if (CROP_EXTRACT_CACHE.size >= MAX_CROP_CACHE) {
    const oldest = CROP_EXTRACT_CACHE.keys().next().value;
    if (oldest !== undefined) CROP_EXTRACT_CACHE.delete(oldest);
  }
  CROP_EXTRACT_CACHE.set(lower, result);
  return result;
}

function computeExtractCrop(lower: string, text: string): string | null {
  const folded = normalizeText(text, true);

  // 1. Exact match (original and folded)
  for (const [alias, canonical] of SORTED_CROP_ENTRIES) {
    if (
      hasUnicodeWordMatch(lower, alias) ||
      hasUnicodeWordMatch(folded, normalizeText(alias, true))
    ) {
      return canonical;
    }
  }

  // 2. Merged-span exact check ("to mato" -> "tomato", "sweet potato" -> "sweetpotato")
  const spans = buildCandidateSpans(text).filter(
    (s) => s.length >= 4 && !NON_CROP_FUZZY_WORDS.has(s),
  );
  for (const span of spans) {
    for (const [alias, canonical] of SORTED_CROP_ENTRIES) {
      const normAlias = normalizeText(alias, true).replace(/\s+/g, "");
      if (span === normAlias) {
        return canonical;
      }
    }
  }

  // 3. Phonetic + trigram + edit-distance fuzzy match (high confidence >= 0.77)
  let bestCanonical: string | null = null;
  let bestScore = 0;
  for (const span of spans) {
    if (span.length < 4) continue;
    for (const [alias, canonical] of FUZZY_CROP_CANDIDATES) {
      const normAlias = normalizeText(alias, true).replace(/\s+/g, "");
      const score = computeWordSimilarity(span, normAlias);
      if (score > bestScore) {
        bestScore = score;
        bestCanonical = canonical;
      }
    }
  }
  return bestScore >= 0.77 ? bestCanonical : null;
}

export interface CommandCandidate {
  intent: string;
  navTarget: string | null;
  labelEn: string;
  labelTw: string;
}

const COMMAND_CATALOG: CandidateItem<CommandCandidate>[] = [
  {
    id: "market",
    label: "Check Market Prices",
    aliases: ["market", "maket", "maaket", "markit", "price", "prices", "prise", "gua", "guwa", "boo", "buyers", "howmuch"],
    payload: { intent: "check_market", navTarget: "market", labelEn: "Check Market prices", labelTw: "Bue Market (gua boɔ)" },
    priority: 2,
  },
  {
    id: "sell",
    label: "Sell Produce",
    aliases: ["sell", "sel", "cell", "saal", "listing", "listproduce", "publish", "ton", "meton", "tɔn", "metɔn"],
    payload: { intent: "sell_produce", navTarget: "sell", labelEn: "Sell Produce", labelTw: "Tɔn nnɔbae (Sell)" },
    priority: 2,
  },
  {
    id: "transport",
    label: "Find Transport / Riders",
    aliases: ["transport", "transpot", "transprt", "truck", "truk", "rider", "lorry", "lori", "lore", "lɔre", "okada", "okadda", "aboboyaa", "aboboya", "delivery", "ride"],
    payload: { intent: "find_transport", navTarget: "transport", labelEn: "Find Transport or Riders", labelTw: "Hwehwɛ lɔre (Transport)" },
    priority: 2,
  },
  {
    id: "map",
    label: "Open Map",
    aliases: ["map", "location", "lokeshon", "whereami", "position", "asasemfonyin"],
    payload: { intent: "open_map", navTarget: "map", labelEn: "Open Map", labelTw: "Bue Map" },
    priority: 1,
  },
  {
    id: "profile",
    label: "Open Profile",
    aliases: ["profile", "profail", "profael", "account", "akaunt", "details"],
    payload: { intent: "open_profile", navTarget: "profile", labelEn: "Open Profile", labelTw: "Bue Profile" },
    priority: 1,
  },
  {
    id: "settings",
    label: "Open Settings",
    aliases: ["settings", "seting", "setings", "siting", "options", "preferences", "nhyehye", "nhyehyee"],
    payload: { intent: "open_settings", navTarget: "settings", labelEn: "Open Settings", labelTw: "Bue Settings" },
    priority: 1,
  },
  {
    id: "home",
    label: "Go Home",
    aliases: ["home", "fie", "dashboard", "dashbord", "mainscreen"],
    payload: { intent: "go_home", navTarget: "home", labelEn: "Go to Home", labelTw: "San kɔ fie (Home)" },
    priority: 1,
  },
];

let CACHED_CROP_CATALOG: CandidateItem<string>[] | null = null;

function getCropCatalog(): CandidateItem<string>[] {
  if (CACHED_CROP_CATALOG) return CACHED_CROP_CATALOG;
  const grouped = new Map<string, string[]>();
  for (const [alias, canonical] of Object.entries(CROP_MAP)) {
    const arr = grouped.get(canonical) ?? [];
    arr.push(alias);
    grouped.set(canonical, arr);
  }
  CACHED_CROP_CATALOG = Array.from(grouped.entries()).map(([canonical, aliases]) => ({
    id: canonical.toLowerCase(),
    label: canonical,
    aliases,
    payload: canonical,
  }));
  return CACHED_CROP_CATALOG;
}

export function suggestCommands(text: string, limit = 3, minScore = 0.56) {
  return rankClosestMatches(text, COMMAND_CATALOG, { minScore, limit });
}

export function suggestCrops(text: string, limit = 3, minScore = 0.58) {
  return rankClosestMatches(text, getCropCatalog(), { minScore, limit });
}

const UNIT_ALIASES: Record<string, string> = {
  bag: "bags",
  bags: "bags",
  sack: "sacks",
  sacks: "sacks",
  nkotokuo: "bags",
  kotoku: "bags",
  crate: "crates",
  crates: "crates",
  box: "boxes",
  boxes: "boxes",
  adaka: "crates",
  basket: "baskets",
  baskets: "baskets",
  kenten: "baskets",
  bowl: "bowls",
  bowls: "bowls",
  olonka: "olonka",
  paint: "paints",
  bunch: "bunches",
  bunches: "bunches",
  tuber: "tubers",
  tubers: "tubers",
  kg: "kg",
  kilo: "kg",
  kilos: "kg",
  kilogram: "kg",
  kilograms: "kg",
  tonne: "tonnes",
  ton: "tonnes",
  tons: "tonnes",
};

/**
 * Extract crop, quantity, unit, and price simultaneously from natural sentences
 * such as "I want to sell 45 crates of tomato at 50 cedis each".
 */
export function extractSellSlots(text: string): ExtractedSlots {
  const slots: ExtractedSlots = {};
  const crop = extractCrop(text);
  if (crop) slots.crop = crop;

  const lower = normalizeText(text, false);
  const folded = normalizeText(text, true);

  // Extract unit if mentioned
  for (const [alias, canonical] of Object.entries(UNIT_ALIASES)) {
    if (hasUnicodeWordMatch(folded, alias)) {
      slots.unit = canonical;
      break;
    }
  }

  const numbers = extractNumbers(text);
  if (numbers.length === 0) return slots;

  // Explicit price pattern: "at 50", "for 50 cedis", "price 50", "GH₵50", "boɔ yɛ 50", "baako yɛ 50"
  const explicitPriceMatch = folded.match(
    /(?:(?:\bat\b|\bprice\b|\bcost\b|\bfor\b|\bboo\b|\bbaako\s+ye\b|\bevery\b)\s+(?:gh₵|gh¢|ghc|₵|¢|cedis?\s*)?(\d+(?:\.\d+)?))|(?:(?:gh₵|gh¢|ghc|₵|¢)\s*(\d+(?:\.\d+)?))|(?:(\d+(?:\.\d+)?)\s*(?:cedis?|ghc)\s*(?:each|per|a\b|baako)?)/iu,
  );
  const explicitQtyMatch = folded.match(
    /(\d+)\s*(?:bags?|sacks?|crates?|box(?:es)?|baskets?|bowls?|olonka|bunch(?:es)?|tubers?|kg|kilos?|nkotokuo|kotoku|adaka|kenten|units?)/iu,
  );

  let matchedPrice: number | undefined;
  let matchedQty: number | undefined;

  if (explicitPriceMatch) {
    const raw =
      explicitPriceMatch[1] ?? explicitPriceMatch[2] ?? explicitPriceMatch[3];
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      matchedPrice = parsed;
    }
  }

  if (explicitQtyMatch) {
    const parsed = Number.parseInt(explicitQtyMatch[1], 10);
    if (Number.isInteger(parsed) && parsed > 0) {
      matchedQty = parsed;
    }
  }

  // Handle "for 50" disambiguation: if only one number and preceded by "for" + no unit + currency OR keyword price
  if (
    matchedPrice !== undefined &&
    matchedQty === undefined &&
    numbers.length >= 2
  ) {
    const qtyCandidate = numbers.find(
      (n) =>
        Number.isInteger(n.value) &&
        n.value > 0 &&
        Math.abs(n.value - matchedPrice!) > 1e-9,
    );
    if (qtyCandidate) matchedQty = qtyCandidate.value;
  } else if (
    matchedQty !== undefined &&
    matchedPrice === undefined &&
    numbers.length >= 2
  ) {
    const priceCandidate = numbers.find(
      (n) => n.value > 0 && Math.abs(n.value - matchedQty!) > 1e-9,
    );
    if (priceCandidate) matchedPrice = priceCandidate.value;
  } else if (
    matchedQty === undefined &&
    matchedPrice === undefined &&
    numbers.length >= 2
  ) {
    // Default order in natural speech: "sell 20 tomato 50" -> qty first, price second
    const first = numbers[0];
    const second = numbers[1];
    if (second.isCurrencyHint && !first.isCurrencyHint) {
      matchedQty = Math.round(first.value);
      matchedPrice = second.value;
    } else if (first.isCurrencyHint && !second.isCurrencyHint) {
      matchedPrice = first.value;
      matchedQty = Math.round(second.value);
    } else if (Number.isInteger(first.value) && first.value > 0) {
      matchedQty = first.value;
      matchedPrice = second.value > 0 ? second.value : undefined;
    }
  } else if (
    matchedQty === undefined &&
    matchedPrice === undefined &&
    numbers.length === 1
  ) {
    const only = numbers[0];
    if (
      only.isCurrencyHint ||
      /\b(price|cost|cedi|cedis|boɔ|boo|sika)\b/i.test(lower)
    ) {
      matchedPrice = only.value;
    } else if (Number.isInteger(only.value) && only.value > 0) {
      matchedQty = only.value;
    }
  }

  // If "change/update price to X" was written without currency keyword, guard caller via edit detection
  if (matchedQty !== undefined && Number.isInteger(matchedQty) && matchedQty > 0) {
    slots.quantity = matchedQty;
  }
  if (matchedPrice !== undefined && Number.isFinite(matchedPrice) && matchedPrice > 0) {
    slots.price = matchedPrice;
  }
  return slots;
}

// ---------------------------------------------------------------------------
// Negation & Speech-Act Classification (Execute vs. Answer)
// ---------------------------------------------------------------------------

const NEGATION_PATTERNS = [
  /\b(?:don'?t|do\s+not|cannot|can'?t|won'?t|never|not|stop\s+it\s+no|no\s+need|without)\b/iu,
  /\b(?:mempe|mmpɛ|mempɛ|daabi|nnyɛ|nnye|nhia)\b/iu,
];

export function hasNegationBefore(text: string, targetKeywords: string[]): boolean {
  const folded = normalizeText(text, true);
  for (const kw of targetKeywords) {
    const kwFolded = normalizeText(kw, true);
    const idx = folded.indexOf(kwFolded);
    if (idx < 0) continue;
    const prefix = folded.slice(Math.max(0, idx - 28), idx);
    if (
      /\b(dont|do not|never|not|no|cannot|cant|wont|shouldnt|mempe|mmpe|daabi|nnye)\b/i.test(
        prefix,
      )
    ) {
      return true;
    }
  }
  return false;
}

export function isNegatedCommand(text: string): boolean {
  const lower = text.toLowerCase();
  return NEGATION_PATTERNS.some((re) => re.test(lower));
}

export type SpeechAct = "execute" | "answer" | "meta" | "social";

export function classifySpeechAct(text: string): SpeechAct {
  const raw = (text || "").trim();
  const lower = raw.toLowerCase();
  const folded = normalizeText(raw, true);

  // Explicit greetings / gratitude / farewells
  if (
    /^(?:akwaaba|hello|hi|hey|good morning|good afternoon|good evening|meda wo akye|medaase|meda wo ase|thank you|thanks|bye|goodbye|nante yie)[!.,\s]*$/iu.test(
      raw,
    )
  ) {
    return "social";
  }

  // Questions directed at the assistant's capabilities or state
  if (
    /\b(?:what can you do|who are you|help me understand|how do you work|what did i say|what is my draft|repeat that|show draft|dɛn na wobɛtumi|hwan ne wo)\b/iu.test(
      folded,
    )
  ) {
    return "meta";
  }

  // Clear direct-action commands (imperative navigation/selling)
  const strongExecutePatterns = [
    /^(?:please\s+|kindly\s+|hey kofi\s+|kofi\s+)?(?:open|go to|take me to|show me|navigate to|switch to|bring up|launch|head to|visit|bue|kɔ|ko|fa me kɔ|fa me ko|san kɔ|san ko|hwehwɛ|hwehwe)\b/iu,
    /^(?:please\s+|i want to\s+|i'd like to\s+|i would like to\s+|let me\s+|help me\s+|can you\s+|me pɛ sɛ\s+|mepe se\s+)?(?:sell|list|post|publish|tɔn|ton|metɔn|meton)\b/iu,
    /^(?:find|book|get|call|need|i need|search for|check)\s+(?:a\s+|me\s+a\s+)?(?:transport|truck|rider|lorry|lɔre|lore|okada|aboboyaa|ride|market|prices?|boɔ|boo|gua)\b/iu,
    /^(?:where am i|my location|my position|my profile|my account|my settings|go back|back|previous screen|previous page)\b/iu,
    /^(?:cancel|stop|abort|forget it|never mind|leave it|start over|reset|clear|gyae)\b[!.,\s]*$/iu,
  ];

  // Clear question / knowledge-seeking patterns
  const strongQuestionPatterns = [
    /\?\s*$/,
    /\b(?:why|how do i|how can i|how should i|how to|what is|what are|what causes|what should|what does|what about|when should|when do|when is|where do i|where can i|where should|which|who|explain|tell me about|describe|tips for|advice on|difference between|best way to|how long|how many days|how often|how much water|how much fertilizer|how much seed|how much space)\b/iu,
    /\b(?:adɛn|aden|mɛyɛ dɛn|meye den|dɛn na|den na|ɛyɛ dɛn|eye den|hefa na|bere bɛn|bere ben|kwan bɛn|kwan ben)\b/iu,
    /\b(?:should i|can i|could i|is it good|is it bad|is it safe|are my|my .+ (?:yellow|brown|dying|rotting|wilting|curling|spotted|dry|eaten|sick)|disease|blight|worm|pest|fungus|virus|insect|bug|rot|wilt|weevil|fertilizer|compost|manure|harvest|store|storage|spacing|soil|watering|irrigate|germinat|prune|mulch|spray|organic)\b/iu,
  ];

  // "Where am I?" is always a map execution command
  if (/\b(?:where am i|show my location|asase mfonyin)\b/iu.test(folded)) {
    return "execute";
  }

  // Pure calculation / math expression indicators (must contain digits/math/units/economics)
  const isCalcQuery =
    /(?:\d+\s*(?:\*|x|×|÷|\/|\+|-|times|multiplied by|plus|minus|divided by)\s*\d+)/iu.test(
      raw,
    ) ||
    /\b(?:calculate|compute|total for|total of|what is the total|what's the total|profit|revenue|margin|percent|%|acres? to hectares?|hectares? to acres?|kg to bags?|bags? to kg)\b/iu.test(
      folded,
    ) ||
    (/\b(?:how much is|what is)\b/iu.test(folded) &&
      /\d/.test(raw) &&
      /\b(?:at|for|each|times|plus|minus|divided|bags?|crates?|cedis?|kg|acres?|hectares?)\b/iu.test(
        folded,
      ));

  if (isCalcQuery) return "answer";

  // "How much is tomato / maize price / check price" is a market execution command
  if (
    /\b(?:how much (?:is|are|does|for)|check (?:the )?price|price of|prices for|gua boɔ|boo)\b/iu.test(
      lower,
    ) &&
    extractCrop(raw) !== null &&
    !/\b(?:water|fertilizer|seed|land|space|time|rain|sun|yield|bags? at|crates? at|times|×|\*)\b/iu.test(
      folded,
    )
  ) {
    return "execute";
  }

  // Fuzzy imperative check (e.g., "Find me a transprt", "Open markit", "Go to setings")
  const hasLeadingActionVerb =
    /^(?:please\s+|kindly\s+|hey kofi\s+|kofi\s+)?(?:open|go to|take me to|show me|navigate to|switch to|bring up|launch|head to|visit|find|book|get|call|need|i need|search for|check|bue|kɔ|ko|fa me kɔ|fa me ko|hwehwɛ|hwehwe)\b/iu.test(
      folded,
    );
  const tokens = tokenize(raw, true);
  const navTargets = [
    "market",
    "price",
    "prices",
    "transport",
    "truck",
    "rider",
    "lorry",
    "okada",
    "aboboyaa",
    "settings",
    "profile",
    "account",
    "map",
    "location",
    "home",
    "dashboard",
  ];
  const hasFuzzyNavTarget = tokens.some(
    (t) => t.length >= 4 && navTargets.some((kw) => fuzzyMatchToken(t, kw)),
  );

  const execHit =
    strongExecutePatterns.some((re) => re.test(folded)) ||
    (hasLeadingActionVerb && hasFuzzyNavTarget);
  const questionHit = strongQuestionPatterns.some((re) => re.test(folded));

  // If a question contains a pest/farming keyword like "how to stop fall armyworm",
  // ALWAYS answer instead of executing "stop" or "sell"!
  if (questionHit && !execHit) return "answer";
  if (questionHit && execHit) {
    if (
      /^(?:why|how|what|when|which|who|explain|tell me|can i|should i|is it|adɛn|aden|mɛyɛ dɛn|meye den)/iu.test(
        folded,
      )
    ) {
      return "answer";
    }
    return "execute";
  }
  if (execHit) return "execute";

  // Bare short utterance with exact or fuzzy/merged navigation target executes directly
  if (
    /\b(?:market|gua|price|prices|sell|tɔn|ton|transport|truck|rider|lorry|lɔre|okada|aboboyaa|map|profile|settings|home|fie)\b/iu.test(
      folded,
    ) &&
    raw.split(/\s+/).length <= 5
  ) {
    return "execute";
  }

  // Catch misspelled or split single commands (e.g. "maket", "ma ket", "trans pot", "a bo boyaa", "guwa")
  if (!questionHit && raw.split(/\s+/).length <= 4) {
    const cmdHits = suggestCommands(raw, 1, 0.82);
    if (cmdHits.length > 0) {
      return "execute";
    }
  }

  return "answer";
}
