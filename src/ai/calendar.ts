/**
 * Local Ghana Agro-Ecological Planting Calendar & Harvest Timeline Advisor.
 * Maps 25+ Ghanaian cities/regions to the 3 rainfall zones:
 *  - Southern / Forest / Coastal (bimodal: Mar–Jul major, Sep–Nov minor)
 *  - Transitional (Bono / Techiman / Sunyani: bimodal Mar–Jul & Sep–Nov)
 *  - Northern Savannah (unimodal: May–Oct rainy season, Nov–Feb Harmattan)
 */

import { extractCrop, normalizeText } from "./nlp.js";

export type GhanaZone = "southern" | "transitional" | "northern";

export interface CropCalendarInfo {
  crop: string;
  twName: string;
  daysToHarvest: string;
  planting: Record<GhanaZone, { months: number[]; en: string; tw: string }>;
}

const MONTH_NAMES_EN = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

const MONTH_NAMES_TW = [
  "Ɔpɛpɔn (Jan)", "Ɔgyefuo (Feb)", "Ɔbɛnem (Mar)", "Oforisuo (Apr)",
  "Kɔtɔnimaa (May)", "Ayɛwohomumɔ (Jun)", "Kitawonsa (Jul)", "Ɔsannaa (Aug)",
  "Ɛbɔ (Sep)", "Ahinime (Oct)", "Obubuo (Nov)", "Ɔpɛnimaa (Dec)",
];

const PLACE_TO_ZONE: Record<string, { zone: GhanaZone; label: string }> = {
  kumasi: { zone: "southern", label: "Kumasi (Ashanti / Forest)" },
  ashanti: { zone: "southern", label: "Ashanti (Forest)" },
  obuasi: { zone: "southern", label: "Obuasi (Ashanti / Forest)" },
  konongo: { zone: "southern", label: "Konongo (Ashanti / Forest)" },
  accra: { zone: "southern", label: "Accra (Greater Accra)" },
  tema: { zone: "southern", label: "Tema (Greater Accra)" },
  kasoa: { zone: "southern", label: "Kasoa (Central)" },
  "cape coast": { zone: "southern", label: "Cape Coast (Central)" },
  central: { zone: "southern", label: "Central Region" },
  takoradi: { zone: "southern", label: "Takoradi (Western)" },
  western: { zone: "southern", label: "Western Region" },
  tarkwa: { zone: "southern", label: "Tarkwa (Western)" },
  koforidua: { zone: "southern", label: "Koforidua (Eastern)" },
  eastern: { zone: "southern", label: "Eastern Region" },
  nsawam: { zone: "southern", label: "Nsawam (Eastern)" },
  ho: { zone: "southern", label: "Ho (Volta)" },
  volta: { zone: "southern", label: "Volta Region" },
  hohoe: { zone: "southern", label: "Hohoe (Volta)" },
  south: { zone: "southern", label: "Southern Ghana" },
  southern: { zone: "southern", label: "Southern Ghana" },
  forest: { zone: "southern", label: "Forest Zone" },
  sunyani: { zone: "transitional", label: "Sunyani (Bono / Transitional)" },
  techiman: { zone: "transitional", label: "Techiman (Bono East / Transitional)" },
  kintampo: { zone: "transitional", label: "Kintampo (Bono East / Transitional)" },
  bono: { zone: "transitional", label: "Bono (Transitional)" },
  brong: { zone: "transitional", label: "Bono / Transitional Zone" },
  ejura: { zone: "transitional", label: "Ejura (Transitional Zone)" },
  transitional: { zone: "transitional", label: "Transitional Zone" },
  tamale: { zone: "northern", label: "Tamale (Northern Savannah)" },
  northern: { zone: "northern", label: "Northern Savannah" },
  north: { zone: "northern", label: "Northern Ghana" },
  bolga: { zone: "northern", label: "Bolgatanga (Upper East)" },
  bolgatanga: { zone: "northern", label: "Bolgatanga (Upper East)" },
  "upper east": { zone: "northern", label: "Upper East" },
  navrongo: { zone: "northern", label: "Navrongo (Upper East)" },
  bawku: { zone: "northern", label: "Bawku (Upper East)" },
  wa: { zone: "northern", label: "Wa (Upper West)" },
  "upper west": { zone: "northern", label: "Upper West" },
  yendi: { zone: "northern", label: "Yendi (Northern)" },
  damongo: { zone: "northern", label: "Damongo (Savannah)" },
  savannah: { zone: "northern", label: "Northern Savannah" },
};

const CROP_CALENDARS: CropCalendarInfo[] = [
  {
    crop: "Maize",
    twName: "Aburo",
    daysToHarvest: "90–120 days",
    planting: {
      southern: { months: [3, 4, 5, 9, 10], en: "March–May (major) and September–October (minor)", tw: "March–May (nsuo kɛseɛ) ne September–October (nsuo ketewa)" },
      transitional: { months: [3, 4, 5, 8, 9], en: "March–May (major) and August–September (minor)", tw: "March–May ne August–September" },
      northern: { months: [5, 6, 7], en: "May–July (single rainy season)", tw: "May–July (nsuo berɛ baako pɛ)" },
    },
  },
  {
    crop: "Tomato",
    twName: "Ntoosi",
    daysToHarvest: "75–100 days after transplanting",
    planting: {
      southern: { months: [3, 4, 8, 9, 10], en: "March–April (rain-fed) and August–October (minor/dry-season irrigated)", tw: "March–April ne August–October (anaa nsuo gugu berɛ)" },
      transitional: { months: [3, 4, 8, 9, 10], en: "March–April and August–October (with irrigation for dry season)", tw: "March–April ne August–October" },
      northern: { months: [9, 10, 11, 12], en: "September–December (irrigated dry season, favored for fewer foliar diseases)", tw: "September–December (irrigation berɛ a yareɛ nni mu pii)" },
    },
  },
  {
    crop: "Yam",
    twName: "Bayerɛ",
    daysToHarvest: "7–9 months",
    planting: {
      southern: { months: [2, 3, 4], en: "February–April (early rains or mulched mounds)", tw: "February–April" },
      transitional: { months: [12, 1, 2, 3, 4], en: "December–April (early dry-mulched mounds in Techiman/Kintampo)", tw: "December–April" },
      northern: { months: [3, 4, 5], en: "March–May as rains approach", tw: "March–May berɛ a nsuo rebɛtɔ" },
    },
  },
  {
    crop: "Cassava",
    twName: "Bankye",
    daysToHarvest: "9–15 months",
    planting: {
      southern: { months: [3, 4, 5, 6, 9, 10], en: "March–June and September–October", tw: "March–June ne September–October" },
      transitional: { months: [3, 4, 5, 6, 8, 9], en: "March–June and August–September", tw: "March–June ne August–September" },
      northern: { months: [5, 6, 7], en: "May–July once rains stabilize", tw: "May–July" },
    },
  },
  {
    crop: "Rice",
    twName: "Ɛmo",
    daysToHarvest: "105–135 days",
    planting: {
      southern: { months: [4, 5, 6, 9], en: "April–June (rain-fed) or year-round under irrigation", tw: "April–June anaa afe nyinaa wɔ irrigation mu" },
      transitional: { months: [4, 5, 6], en: "April–June at peak soil moisture", tw: "April–June" },
      northern: { months: [5, 6, 7], en: "May–July (single wet season)", tw: "May–July" },
    },
  },
  {
    crop: "Cowpea",
    twName: "Adua",
    daysToHarvest: "60–80 days",
    planting: {
      southern: { months: [4, 5, 8, 9, 10], en: "April–May and August–October (best to avoid heavy harvest rain)", tw: "April–May ne August–October" },
      transitional: { months: [4, 5, 8, 9], en: "April–May and August–September", tw: "April–May ne August–September" },
      northern: { months: [6, 7, 8], en: "June–August so pods mature in drier weather", tw: "June–August" },
    },
  },
  {
    crop: "Groundnut",
    twName: "Nkateɛ",
    daysToHarvest: "90–120 days",
    planting: {
      southern: { months: [3, 4, 5, 9], en: "March–May and September", tw: "March–May ne September" },
      transitional: { months: [3, 4, 5, 8, 9], en: "March–May and August–September", tw: "March–May ne August–September" },
      northern: { months: [5, 6, 7], en: "May–July (major northern crop)", tw: "May–July" },
    },
  },
  {
    crop: "Pepper",
    twName: "Mako",
    daysToHarvest: "75–100 days after transplanting",
    planting: {
      southern: { months: [3, 4, 5, 9, 10], en: "March–May and September–October (or year-round irrigated)", tw: "March–May ne September–October" },
      transitional: { months: [3, 4, 5, 8, 9], en: "March–May and August–September", tw: "March–May ne August–September" },
      northern: { months: [5, 6, 10, 11], en: "May–June (rain-fed) and October–November (irrigated)", tw: "May–June ne October–November" },
    },
  },
  {
    crop: "Onion",
    twName: "Gyeene",
    daysToHarvest: "90–120 days after transplanting",
    planting: {
      southern: { months: [9, 10, 11, 12], en: "September–December (drier, cooler period reduces bulb rot)", tw: "September–December" },
      transitional: { months: [9, 10, 11, 12], en: "September–December under irrigation", tw: "September–December" },
      northern: { months: [9, 10, 11, 12, 1], en: "September–January (prime Bawku/Upper East irrigated onion season)", tw: "September–January (Bawku/Upper East gyeene berɛ)" },
    },
  },
  {
    crop: "Plantain",
    twName: "Bɔɔdeɛ",
    daysToHarvest: "12–16 months",
    planting: {
      southern: { months: [3, 4, 5, 6, 9, 10], en: "March–June and September–October (consistent rain)", tw: "March–June ne September–October" },
      transitional: { months: [4, 5, 6, 9], en: "April–June and September in shaded/moist valleys", tw: "April–June ne September" },
      northern: { months: [5, 6], en: "May–June only where supplemental irrigation is available", tw: "May–June (irrigation hia wɔ atifi)" },
    },
  },
  {
    crop: "Cocoa",
    twName: "Kookoo",
    daysToHarvest: "3–5 years to first major pods (main crop Oct–Jan, light crop May–Aug)",
    planting: {
      southern: { months: [4, 5, 6, 7], en: "April–July when rains are well established", tw: "April–July berɛ a nsuo tɔ yie" },
      transitional: { months: [5, 6, 7], en: "May–July in shaded forest pockets", tw: "May–July" },
      northern: { months: [], en: "Not recommended in Northern Savannah (too dry for cocoa)", tw: "Ɛnyɛ papa wɔ Northern Savannah (ɛhɔ yɛ woseɛ dodo)" },
    },
  },
  {
    crop: "Okra",
    twName: "Nkruma",
    daysToHarvest: "50–65 days",
    planting: {
      southern: { months: [3, 4, 5, 8, 9, 10], en: "March–May and August–October (year-round with irrigation)", tw: "March–May ne August–October" },
      transitional: { months: [3, 4, 5, 8, 9], en: "March–May and August–September", tw: "March–May ne August–September" },
      northern: { months: [5, 6, 7], en: "May–July (or irrigated dry season)", tw: "May–July" },
    },
  },
  {
    crop: "Watermelon",
    twName: "Watermelon",
    daysToHarvest: "75–90 days",
    planting: {
      southern: { months: [2, 3, 4, 9, 10, 11], en: "February–April and September–November (sunny, well-drained)", tw: "February–April ne September–November" },
      transitional: { months: [3, 4, 9, 10], en: "March–April and September–October", tw: "March–April ne September–October" },
      northern: { months: [5, 6, 10, 11], en: "May–June and October–November (irrigated)", tw: "May–June ne October–November" },
    },
  },
  {
    crop: "Ginger",
    twName: "Akakadro",
    daysToHarvest: "8–10 months",
    planting: {
      southern: { months: [3, 4, 5], en: "March–May at the start of the major rains", tw: "March–May" },
      transitional: { months: [4, 5], en: "April–May in light well-drained loamy soil", tw: "April–May" },
      northern: { months: [5, 6], en: "May–June with good moisture", tw: "May–June" },
    },
  },
  {
    crop: "Cabbage",
    twName: "Cabbage",
    daysToHarvest: "70–95 days after transplanting",
    planting: {
      southern: { months: [4, 5, 8, 9, 10, 11], en: "April–May and cooler August–November window (or irrigated)", tw: "April–May ne August–November" },
      transitional: { months: [4, 5, 9, 10], en: "April–May and September–October", tw: "April–May ne September–October" },
      northern: { months: [10, 11, 12, 1], en: "October–January (cool Harmattan nights aid firm heads)", tw: "October–January (Harmattan nwunu boa)" },
    },
  },
];

function detectZone(text: string): { zone: GhanaZone; label: string } | null {
  const folded = normalizeText(text, true);
  const sorted = Object.entries(PLACE_TO_ZONE).sort(
    (a, b) => b[0].length - a[0].length,
  );
  for (const [place, info] of sorted) {
    if (new RegExp(`\\b${place}\\b`, "i").test(folded)) {
      return info;
    }
  }
  return null;
}

function detectMonth(text: string): number | null {
  const folded = normalizeText(text, true);
  const aliases: Array<[RegExp, number]> = [
    [/\b(?:january|jan|opepɔn|opepon)\b/i, 1],
    [/\b(?:february|feb|ogyefuo)\b/i, 2],
    [/\b(?:march|mar|obenem)\b/i, 3],
    [/\b(?:april|apr|oforisuo)\b/i, 4],
    [/\b(?:may|kotonimaa)\b/i, 5],
    [/\b(?:june|jun|ayewohomumo)\b/i, 6],
    [/\b(?:july|jul|kitawonsa)\b/i, 7],
    [/\b(?:august|aug|osannaa)\b/i, 8],
    [/\b(?:september|sept?|ebo)\b/i, 9],
    [/\b(?:october|oct|ahinime)\b/i, 10],
    [/\b(?:november|nov|obubuo)\b/i, 11],
    [/\b(?:december|dec|openimaa)\b/i, 12],
  ];
  for (const [regex, num] of aliases) {
    if (regex.test(folded)) return num;
  }
  if (/\b(?:now|this month|seesei|bosome yi)\b/i.test(folded)) {
    return new Date().getMonth() + 1;
  }
  return null;
}

export interface CalendarAnswer {
  reply: string;
  slots: Record<string, unknown>;
}

export function tryAnswerCalendar(
  text: string,
  language: string,
): CalendarAnswer | null {
  const isTwi = language === "tw";
  const folded = normalizeText(text, true);

  const isHarvestTimeQuery =
    /\b(?:how long|how many (?:days|weeks|months)|days to harvest|ready to harvest|maturity|mature|harvest time|bere ben na .* bere|nna sen)\b/i.test(
      folded,
    );
  const isPlantingWhenQuery =
    /\b(?:when (?:should|do|can|to) i? ?plant|can i (?:plant|grow)|should i (?:plant|grow)|best (?:time|month|season) to plant|planting (?:season|time|month|calendar)|what (?:can|should) i plant|crops? (?:to|for) plant|dua bere|bere ben na [a-z]*dua|sow in|plant in)\b/i.test(
      folded,
    );

  if (!isHarvestTimeQuery && !isPlantingWhenQuery) {
    return null;
  }

  const cropName = extractCrop(text);
  const placeInfo = detectZone(text);
  const month = detectMonth(text);

  // 1. Specific crop harvest duration ("How long does tomato take to harvest?")
  if (cropName && isHarvestTimeQuery) {
    const entry = CROP_CALENDARS.find(
      (c) => c.crop.toLowerCase() === cropName.toLowerCase(),
    );
    if (entry) {
      return {
        slots: { topic: "harvest_timeline", crop: entry.crop },
        reply: isTwi
          ? `${entry.twName} (${entry.crop}) gye bɛyɛ ${entry.daysToHarvest} ansa na abere ama woatwa.`
          : `${entry.crop} typically takes ${entry.daysToHarvest} to reach harvest, depending on variety and rainfall.`,
      };
    }
  }

  // 2. Specific crop planting window ("When should I plant maize in Tamale?")
  if (cropName && isPlantingWhenQuery) {
    const entry = CROP_CALENDARS.find(
      (c) => c.crop.toLowerCase() === cropName.toLowerCase(),
    );
    if (entry) {
      if (placeInfo) {
        const z = entry.planting[placeInfo.zone];
        return {
          slots: { topic: "planting_calendar", crop: entry.crop, zone: placeInfo.zone },
          reply: isTwi
            ? `Wɔ ${placeInfo.label} no, bere pa a wode bɛdua ${entry.twName} ne ${z.tw}. Ɛgye bɛyɛ ${entry.daysToHarvest} na abere.`
            : `In ${placeInfo.label}, the best planting window for ${entry.crop} is ${z.en}. Expect harvest in about ${entry.daysToHarvest}.`,
        };
      }
      return {
        slots: { topic: "planting_calendar", crop: entry.crop },
        reply: isTwi
          ? `${entry.twName}: Southern Ghana (${entry.planting.southern.tw}), Transitional (${entry.planting.transitional.tw}), Northern (${entry.planting.northern.tw}). Ɛgye ${entry.daysToHarvest}.`
          : `For ${entry.crop}: Southern/Forest ${entry.planting.southern.en}; Transitional ${entry.planting.transitional.en}; Northern Savannah ${entry.planting.northern.en}. Typical maturity: ${entry.daysToHarvest}.`,
      };
    }
  }

  // 3. Month-based recommendation ("What can I plant in April in Kumasi?")
  if (month !== null && isPlantingWhenQuery) {
    const zone: GhanaZone = placeInfo?.zone ?? "southern";
    const zoneLabel = placeInfo?.label ?? "Southern/Forest Ghana";
    const matching = CROP_CALENDARS.filter((c) =>
      c.planting[zone].months.includes(month),
    );
    const monthLabelEn = MONTH_NAMES_EN[month - 1];
    const monthLabelTw = MONTH_NAMES_TW[month - 1];
    if (matching.length === 0) {
      return {
        slots: { topic: "planting_calendar", month: monthLabelEn, zone },
        reply: isTwi
          ? `Wɔ ${monthLabelTw} wɔ ${zoneLabel} no, nsuo yɛ ketewa. Fa irrigation dua nneɛma te sɛ ntoosi, gyeene, anaa mako, na si gya kwan.`
          : `${monthLabelEn} is mostly dry in ${zoneLabel}. Stick to irrigated vegetables like tomato, onion, cabbage, or pepper, and prepare dry-season firebelts.`,
      };
    }
    const listEn = matching.map((c) => c.crop).slice(0, 7).join(", ");
    const listTw = matching.map((c) => c.twName).slice(0, 7).join(", ");
    return {
      slots: { topic: "planting_calendar", month: monthLabelEn, zone },
      reply: isTwi
        ? `Wɔ ${monthLabelTw} (${zoneLabel}) no, wobɛtumi adua: ${listTw}. Ka sɛ "bere bɛn na mɛdua [crop]" ma menkyerɛ wo mu yie.`
        : `In ${monthLabelEn} (${zoneLabel}), good crops to plant include ${listEn}. Ask about any specific crop for spacing and harvest timing.`,
    };
  }

  return null;
}
