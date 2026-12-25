/**
 * GHarvest AI — Kofi domain flows, role recognition, platform adapter contracts,
 * app navigation guides, order/transaction honesty checks, transport logistics
 * extraction, crop diagnostic follow-ups, and slower-speech formatting.
 *
 * Strictly zero external AI APIs — 100% local, deterministic, fast (< 1 ms).
 * Strictly honest: never invents buyers, listings, market prices, bookings,
 * payments, or confident diagnoses from vague symptoms.
 */

import { extractCrop, extractPrimaryNumber, normalizeText } from "./nlp.js";
import { GHANA_CITIES } from "./weather.js";

export type UserRole = "farmer" | "buyer" | "transporter" | "stakeholder";
export type SpeechRate = "normal" | "slow";

// ---------------------------------------------------------------------------
// Optional GHarvest Platform Record Adapters (default = honest unavailable)
// ---------------------------------------------------------------------------

export interface BuyerRecord {
  name: string;
  location: string;
  crops: string[];
  requirements?: string;
  contactHint?: string;
}

export interface ProduceListingRecord {
  id: string;
  farmerName: string;
  crop: string;
  quantity: number;
  unit: string;
  pricePerUnit: number;
  location: string;
  status: "listed" | "reserved" | "purchased";
}

export interface TransporterRecord {
  name: string;
  vehicleType: string;
  capacity?: string;
  location: string;
  availability?: string;
}

export interface OrderStatusRecord {
  orderId: string;
  status: string;
  farmerConfirmed?: boolean;
  paymentStatus?: string;
  deliveryNote?: string;
  updatedAt?: string;
}

export interface PlatformQueryResult<T> {
  status: "ok" | "unavailable";
  records: T[];
  message?: string;
}

export interface GHarvestPlatformAdapter {
  searchBuyers?(query: { crop?: string; location?: string }): PlatformQueryResult<BuyerRecord>;
  searchListings?(query: {
    crop?: string;
    minQuantity?: number;
    location?: string;
  }): PlatformQueryResult<ProduceListingRecord>;
  searchTransporters?(query: {
    pickupLocation?: string;
    deliveryLocation?: string;
    quantity?: number;
    vehicleType?: string;
  }): PlatformQueryResult<TransporterRecord>;
  getOrderStatus?(query: { orderId?: string }): PlatformQueryResult<OrderStatusRecord>;
}

export class UnavailableGHarvestPlatformAdapter implements GHarvestPlatformAdapter {
  searchBuyers(): PlatformQueryResult<BuyerRecord> {
    return {
      status: "unavailable",
      records: [],
      message: "The GHarvest buyer directory is not connected yet.",
    };
  }
  searchListings(): PlatformQueryResult<ProduceListingRecord> {
    return {
      status: "unavailable",
      records: [],
      message: "The GHarvest live listings database is not connected yet.",
    };
  }
  searchTransporters(): PlatformQueryResult<TransporterRecord> {
    return {
      status: "unavailable",
      records: [],
      message: "The GHarvest transport provider registry is not connected yet.",
    };
  }
  getOrderStatus(): PlatformQueryResult<OrderStatusRecord> {
    return {
      status: "unavailable",
      records: [],
      message: "The GHarvest order and payment records are not connected yet.",
    };
  }
}

// ---------------------------------------------------------------------------
// Role Recognition & Role-Tailored Guidance
// ---------------------------------------------------------------------------

export function detectUserRole(text: string): UserRole | null {
  const folded = normalizeText(text, true);
  if (/\b(?:how do i|how to|steps to|where do i|where can i|explain how)\b/i.test(folded)) {
    return null;
  }

  if (
    /\b(?:i am a|im a|i work as a|as a|my role is|register as a?|switch to|meye)\s+(?:a\s+)?(?:farmer|grower|planter|peasant|cocoa farmer|maize farmer|tomato farmer|okuafo|kuafo)\b/i.test(
      folded,
    ) ||
    /\b(?:okuafo|kuafo)\s+(?:ne me|na meye)\b/i.test(folded)
  ) {
    return "farmer";
  }

  if (
    /\b(?:i am a|im a|i work as a|as a|my role is|register as a?|switch to|meye)\s+(?:a\s+)?(?:buyer|trader|wholesaler|retailer|aggregator|market woman|odwadini|dwadini)\b/i.test(
      folded,
    ) ||
    /\b(?:i buy|i want to buy produce for resale|buying produce)\b/i.test(folded)
  ) {
    return "buyer";
  }

  if (
    /\b(?:i am a|im a|i work as a|as a|my role is|register as a?|switch to|meye)\s+(?:a\s+)?(?:transporter|driver|truck driver|lorry driver|rider|okada rider|aboboyaa driver|haulier|carrier)\b/i.test(
      folded,
    ) ||
    /\b(?:i drive a (?:truck|lorry|van|kia|pickup)|i have a (?:truck|lorry|van|vehicle) for hire|meka lore)\b/i.test(
      folded,
    )
  ) {
    return "transporter";
  }

  if (
    /\b(?:i am a|im a|i work at a|i run a|i own a|we are a|as a|my role is|register as a?|switch to)\s+(?:a\s+|an\s+)?(?:processor|processing business|mill|miller|school|restaurant|hotel|caterer|institution|hospital|extension officer|stakeholder|ngo|cooperative)\b/i.test(
      folded,
    )
  ) {
    return "stakeholder";
  }

  return null;
}

export function getRoleLabel(role: UserRole, language: string): string {
  const isTwi = language === "tw";
  if (role === "farmer") return isTwi ? "okuafo (farmer)" : "farmer";
  if (role === "buyer") return isTwi ? "odwadini / buyer" : "buyer or trader";
  if (role === "transporter") return isTwi ? "transporter / lɔre driver" : "transporter";
  return isTwi ? "agricultural stakeholder (processor/school/restaurant)" : "agricultural stakeholder";
}

export function getRoleNextStepGuidance(role: UserRole, language: string): string {
  const isTwi = language === "tw";
  if (role === "farmer") {
    return isTwi
      ? "Sɛ okuafo no, wobɛtumi aka sɛ: 'tɔn me aburo', 'hwehwɛ buyers ma me ntoosi', 'hwehwɛ lɔre', 'me ntoosi ahahan ayɛ akokɔsradeɛ', anaa 'check me orders'. Dɛn na wopɛ sɛ yɛdi kan yɛ?"
      : "As a farmer, I can help you: 1) list produce for sale step by step, 2) check for buyers, 3) arrange farm transportation, 4) get practical farming and crop-health guidance, or 5) check order steps. What would you like to do first?";
  }
  if (role === "buyer") {
    return isTwi
      ? "Sɛ buyer anaa odwadini no, wobɛtumi aka sɛ: 'mehia aburo nkotokuo 500', 'hwehwɛ akuafo a wɔtɔn ɛmo', 'check me order status', anaa 'hwehwɛ lɔre ma me nneɛma'. Dɛn na wopɛ sɛ yɛdi kan yɛ?"
      : "As a buyer or trader, I can help you: 1) source produce including bulk quantities from multiple farms, 2) check available supplier listings, 3) coordinate pickup transport, or 4) check how to place and track orders. What are you looking to buy today?";
  }
  if (role === "transporter") {
    return isTwi
      ? "Sɛ transporter no, wobɛtumi aka sɛ: 'mɛyɛ dɛn aregister me lɔre?', 'hwehwɛ pickup ne delivery', anaa 'check transport bookings'. Dɛn na wopɛ sɛ yɛboa wo wɔ ho?"
      : "As a transporter, I can help you: 1) register your vehicle step by step, 2) review pickup and delivery requirements including multi-farm loads, 3) check delivery guidance, or 4) manage account and support steps. What would you like to do first?";
  }
  return isTwi
    ? "Sɛ processor, school, restaurant, anaa stakeholder no, wobɛtumi aka sɛ: 'mehia aburo nkotokuo 500 ma me adwuma', 'hwehwɛ akuafo pii', 'yɛ multi-farm transport plan', anaa 'bisa afuo ho nsɛm'. Dɛn na yɛmfa mfi aseɛ?"
    : "As an agricultural stakeholder, I can help you: 1) plan bulk sourcing across multiple farms, 2) coordinate multi-farm pickup logistics, 3) look up verified farming guidance, or 4) navigate GHarvest orders and support. What would you like to start with?";
}

// ---------------------------------------------------------------------------
// Farming Location, Unit & Availability Extractors
// ---------------------------------------------------------------------------

const EXTRA_GHANA_FARM_TOWNS: ReadonlyArray<readonly [string, string]> = [
  ["afram plains", "Afram Plains"],
  ["agona swedru", "Agona Swedru"],
  ["sefwi wiawso", "Sefwi Wiawso"],
  ["assin fosu", "Assin Fosu"],
  ["nsawam", "Nsawam"],
  ["ejisu", "Ejisu"],
  ["mampong", "Mampong"],
  ["konongo", "Konongo"],
  ["swedru", "Swedru"],
  ["somanya", "Somanya"],
  ["berekum", "Berekum"],
  ["kadjebi", "Kadjebi"],
  ["asamankese", "Asamankese"],
  ["wenchi", "Wenchi"],
  ["atebubu", "Atebubu"],
  ["navrongo", "Navrongo"],
  ["yendi", "Yendi"],
  ["bimbilla", "Bimbilla"],
  ["dambai", "Dambai"],
  ["hohoe", "Hohoe"],
  ["kpando", "Kpando"],
  ["aflao", "Aflao"],
  ["sogakope", "Sogakope"],
  ["mankessim", "Mankessim"],
  ["bekwai", "Bekwai"],
  ["nsuta", "Nsuta"],
  ["dormaa", "Dormaa"],
  ["nkoranza", "Nkoranza"],
  ["bole", "Bole"],
  ["damongo", "Damongo"],
  ["nalerigu", "Nalerigu"],
  ["paga", "Paga"],
  ["dodowa", "Dodowa"],
  ["aburi", "Aburi"],
  ["suhum", "Suhum"],
  ["akwatia", "Akwatia"],
  ["akosombo", "Akosombo"],
  ["ada", "Ada"],
];

function matchKnownGhanaLocation(folded: string): string | null {
  for (const [key, label] of EXTRA_GHANA_FARM_TOWNS) {
    if (key.length <= 3) {
      if (new RegExp(`\\b${key}\\b`, "i").test(folded)) return label;
    } else if (folded.includes(key)) {
      return label;
    }
  }
  for (const [key, coord] of Object.entries(GHANA_CITIES)) {
    if (key.length <= 2) {
      if (new RegExp(`\\b${key}\\b`, "i").test(folded)) return coord.name;
    } else if (folded.includes(key)) {
      return coord.name;
    }
  }
  return null;
}

export function extractProduceLocation(text: string): string | null {
  const folded = normalizeText(text, true);
  const known = matchKnownGhanaLocation(folded);
  if (known) return known;

  const prepMatch = text.match(
    /\b(?:located in|located at|pickup (?:from|in|at)|farm is in|around|near|in|at|from)\s+([A-Z][a-zA-Z]+(?:\s+[A-Z][a-zA-Z]+)?)/,
  );
  if (prepMatch) {
    const candidate = prepMatch[1].trim();
    if (
      !/^(?:Ghana|Yes|No|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|My|The|This|Next)$/i.test(
        candidate,
      )
    ) {
      return candidate;
    }
  }
  return null;
}

export function extractUnit(text: string): string | null {
  const folded = normalizeText(text, true);
  const rules: ReadonlyArray<[RegExp, string]> = [
    [/\b(?:bags?|nkotokuo|kotokuo)\b/i, "bags"],
    [/\b(?:crates?|adaka)\b/i, "crates"],
    [/\b(?:sacks?)\b/i, "sacks"],
    [/\b(?:baskets?|kenten)\b/i, "baskets"],
    [/\b(?:boxes?)\b/i, "boxes"],
    [/\b(?:tonnes?|tons?)\b/i, "tonnes"],
    [/\b(?:kilos?|kilograms?|kg)\b/i, "kg"],
    [/\b(?:bunches?)\b/i, "bunches"],
    [/\b(?:tubers?)\b/i, "tubers"],
    [/\b(?:bowls?)\b/i, "bowls"],
    [/\b(?:olonkas?)\b/i, "olonka"],
  ];
  for (const [re, unit] of rules) {
    if (re.test(folded)) return unit;
  }
  return null;
}

export function extractAvailability(text: string): string | null {
  const folded = normalizeText(text, true);
  if (/\b(?:right now|now|immediately|ready now|available now|seesei)\b/i.test(folded)) {
    return "now";
  }
  if (/\b(?:today|nne)\b/i.test(folded)) return "today";
  if (/\b(?:tomorrow|okyena)\b/i.test(folded)) return "tomorrow";
  if (/\b(?:this week|dapen yi)\b/i.test(folded)) return "this week";
  if (/\b(?:next week|dapen a ebeba)\b/i.test(folded)) return "next week";
  if (/\b(?:next month|bosome a ebeba)\b/i.test(folded)) return "next month";
  if (/\b(?:in\s+\d+\s+(?:days?|weeks?|months?))\b/i.test(folded)) {
    return folded.match(/\b(in\s+\d+\s+(?:days?|weeks?|months?))\b/i)![1];
  }
  const dayMatch = folded.match(
    /\b(?:on\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i,
  );
  if (dayMatch) {
    const d = dayMatch[1];
    return d.charAt(0).toUpperCase() + d.slice(1);
  }
  const dateMatch = text.match(
    /\b(\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2})\b/i,
  );
  if (dateMatch) return dateMatch[1];
  return null;
}

// ---------------------------------------------------------------------------
// Transport & Multi-Farm Logistics Extraction
// ---------------------------------------------------------------------------

export interface ExtractedTransportSlots {
  pickupLocation?: string;
  deliveryLocation?: string;
  quantity?: number;
  unit?: string;
  vehicleType?: string;
  collectionDate?: string;
  loadingNotes?: string;
  multiFarm?: boolean;
  crop?: string;
}

const VEHICLE_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/\b(?:trailer|articulated|long truck|10[- ]wheeler)\b/i, "trailer"],
  [/\b(?:cargo truck|big truck|lorry|lore|truck)\b/i, "truck"],
  [/\b(?:kia|rhino|mighty|hyundai)\b/i, "KIA truck"],
  [/\b(?:pickup|pick-up|navara|hilux)\b/i, "pickup"],
  [/\b(?:van|sprinter|minibus)\b/i, "van"],
  [/\b(?:aboboyaa|tricycle|motorking)\b/i, "aboboyaa"],
  [/\b(?:okada|motorbike|motorcycle|bike)\b/i, "okada"],
];

export function extractVehicleType(text: string): string | null {
  const folded = normalizeText(text, true);
  for (const [re, label] of VEHICLE_PATTERNS) {
    if (re.test(folded)) return label;
  }
  return null;
}

export function extractTransportSlots(text: string): ExtractedTransportSlots {
  const folded = normalizeText(text, true);
  const out: ExtractedTransportSlots = {};

  const routeMatch = text.match(
    /\bfrom\s+([A-Za-z][A-Za-z\s]{1,28}?)\s+to\s+([A-Za-z][A-Za-z\s]{1,28}?)(?=[,.;!?]|\s+(?:on|tomorrow|today|next|with|for)\b|$)/i,
  );
  if (routeMatch) {
    out.pickupLocation = matchKnownGhanaLocation(normalizeText(routeMatch[1], true)) || routeMatch[1].trim();
    out.deliveryLocation = matchKnownGhanaLocation(normalizeText(routeMatch[2], true)) || routeMatch[2].trim();
  } else {
    const pickupOnly = text.match(/\b(?:pickup|pick up|collect|from)\s+(?:from|in|at)?\s*([A-Za-z][A-Za-z\s]{1,25}?)(?=[,.;!?]|\s+(?:tomorrow|today|next|for)\b|$)/i);
    const deliveryOnly = text.match(/\b(?:deliver|delivery|drop off|to)\s+(?:to|in|at)?\s*([A-Za-z][A-Za-z\s]{1,25}?)(?=[,.;!?]|\s+(?:tomorrow|today|next|for)\b|$)/i);
    if (pickupOnly) {
      out.pickupLocation = matchKnownGhanaLocation(normalizeText(pickupOnly[1], true)) || pickupOnly[1].trim();
    }
    if (deliveryOnly) {
      out.deliveryLocation = matchKnownGhanaLocation(normalizeText(deliveryOnly[1], true)) || deliveryOnly[1].trim();
    }
    if (!out.pickupLocation && !out.deliveryLocation) {
      const singleLoc = matchKnownGhanaLocation(folded);
      if (singleLoc) out.pickupLocation = singleLoc;
    }
  }

  const crop = extractCrop(text);
  if (crop) out.crop = crop;

  const qty = extractPrimaryNumber(text);
  if (qty !== null && qty > 0 && Number.isInteger(qty)) out.quantity = qty;

  const unit = extractUnit(text);
  if (unit) out.unit = unit;

  const vehicle = extractVehicleType(text);
  if (vehicle) out.vehicleType = vehicle;

  const date = extractAvailability(text);
  if (date) out.collectionDate = date;

  if (/\b(?:several farms|multiple farms|multi[- ]?farm|many farms|\d+\s+farms)\b/i.test(folded)) {
    out.multiFarm = true;
  }

  const loadingMatch = text.match(/\b(?:loading|note|notes|special|need loaders|loaders|tarpaulin|fragile|careful)\b.*$/i);
  if (loadingMatch) out.loadingNotes = loadingMatch[0].trim().slice(0, 120);

  return out;
}

// ---------------------------------------------------------------------------
// Buyer Discovery & Bulk Sourcing Detectors
// ---------------------------------------------------------------------------

export function isBuyerDiscoveryQuery(text: string): boolean {
  const folded = normalizeText(text, true);
  return (
    /\b(?:who is buying|where (?:can i|do i) find buyers?|find buyers?|looking for buyers?|any buyers?|buyers? (?:for|around|near)|who wants? to buy|hwan na otɔ|hwan na oto|hwehwe buyers?)\b/i.test(
      folded,
    ) && !/\b(?:how do i|how to)\s+find buyers?\b/i.test(folded)
  );
}

export function isBulkSourcingQuery(text: string): boolean {
  const folded = normalizeText(text, true);
  if (isTransportLogisticsRequest(text)) return false;
  if (/\b(?:i need|we need)\s+(?:a\s+)?(?:truck|lorry|lore|van|kia|pickup|aboboyaa|okada|vehicle|transport)\b/i.test(folded)) {
    return false;
  }
  const hasNeedVerb =
    /\b(?:i need|we need|looking to buy|want to buy|need to source|source|procure|bulk order|for my (?:processing|school|restaurant|business|factory|hotel)|find farmers? selling|who is selling)\b/i.test(
      folded,
    );
  const hasProduceOrQty =
    extractCrop(text) !== null ||
    /\b\d+\s*(?:bags?|crates?|sacks?|tonnes?|tons?|kg|baskets?)\b/i.test(folded);
  return hasNeedVerb && hasProduceOrQty;
}

export function isTransportLogisticsRequest(text: string): boolean {
  const folded = normalizeText(text, true);
  if (/\b(?:how do i|how to)\s+(?:find transport|get a truck|register (?:my )?vehicle)\b/i.test(folded)) {
    return false;
  }
  const hasTransportWord =
    /\b(?:truck|lorry|lore|van|kia|pickup|aboboyaa|okada|vehicle|transport|transportation|delivery|haul)\b/i.test(
      folded,
    );
  const hasQuantityOrRoute =
    /\b(?:need a|arrange|book|hire|get a|find a|move|carry|transport my|from .+ to|multiple farms|several farms|\d+\s*(?:bags?|crates?|sacks?|tonnes?|tons?))\b/i.test(
      folded,
    );
  return hasTransportWord && hasQuantityOrRoute;
}

// ---------------------------------------------------------------------------
// Order & Transaction Status / Honest Guidance
// ---------------------------------------------------------------------------

export interface OrderQueryResponse {
  intent: "order_status" | "order_guidance";
  reply: string;
  navTarget: string | null;
  slots: Record<string, unknown>;
}

export function tryHandleOrderQuery(
  text: string,
  language: string,
  adapter: GHarvestPlatformAdapter,
): OrderQueryResponse | null {
  const isTwi = language === "tw";
  const folded = normalizeText(text, true);

  // Confirm receipt guidance
  if (/\b(?:how do i|how to)\s+confirm\b.*\b(?:receiv|got|order|produce|delivery)\b/i.test(folded)) {
    return {
      intent: "order_guidance",
      navTarget: "market",
      slots: { topic: "confirm_receipt" },
      reply: isTwi
        ? "Sɛ wonya wo nnɔbae no wie a: 1) Hwɛ dodow ne nea ɛteɛ ansa na woa-confirm. 2) Bue wo Orders wɔ GHarvest mu. 3) Paw order no na mia 'Confirm Received'. Mfa mmɛyɛ saa sɛ nneɛma no nnnuru ɛ."
        : "To confirm you received your produce: 1) Check the quantity and quality first. 2) Open Orders in GHarvest. 3) Select the order and tap Confirm Received. Do not confirm receipt before you actually inspect the produce.",
    };
  }

  // Produce has not arrived guidance
  if (
    /\b(?:has not arrived|hasnt arrived|didnt arrive|did not arrive|late delivery|missing order|never arrived|produce not delivered)\b/i.test(
      folded,
    )
  ) {
    return {
      intent: "order_guidance",
      navTarget: "settings",
      slots: { topic: "order_not_arrived" },
      reply: isTwi
        ? "Sɛ wo nnɔbae nnnuru ɛ a: 1) Mfa 'Confirm Received' ɛ. 2) Hwɛ wo order status ne transporter nɔma wɔ Orders mu. 3) Frɛ seller anaa transporter no. 4) Sɛ ɛbɔ so a, fa GHarvest Support kasa wɔ Settings mu. Menntumi nnhwɛ live delivery status seesei bere a records nni connection."
        : "If your produce has not arrived: 1) Do not tap Confirm Received. 2) Check the order details and contact the farmer or transporter listed on the order. 3) If you cannot reach them or the issue is not resolved, contact GHarvest support through Settings. I cannot confirm live delivery status without access to your order records.",
    };
  }

  // Payment honesty boundary
  if (
    /\b(?:has my payment|is my payment|payment been received|payment received|payment released|did they pay|have i been paid|was payment made)\b/i.test(
      folded,
    )
  ) {
    const orderIdMatch = text.match(/\b(?:order\s*#?|#)\s*([A-Za-z0-9-]{3,20})\b/i);
    const res = adapter.getOrderStatus
      ? adapter.getOrderStatus({ orderId: orderIdMatch?.[1] })
      : { status: "unavailable" as const, records: [] };
    if (res.status === "ok" && res.records.length > 0) {
      const rec = res.records[0];
      return {
        intent: "order_status",
        navTarget: "market",
        slots: { order: rec, source: "platform_record" },
        reply: isTwi
          ? `Order ${rec.orderId} payment status wɔ GHarvest records mu ne: ${rec.paymentStatus || "not recorded yet"}.`
          : `According to GHarvest records, payment status for order ${rec.orderId} is: ${rec.paymentStatus || "not recorded yet"}.`,
      };
    }
    return {
      intent: "order_status",
      navTarget: null,
      slots: { source: "unavailable", payment_verified: false },
      reply: isTwi
        ? "Menntumi nka sɛ wɔatua sika no anaa wɔagyae sika no efisɛ GHarvest payment ne order records nni connection seesei. Mesrɛ wo check wo Orders ne MoMo transaction history ankasa."
        : "I cannot confirm whether payment has been received, released, or completed because I do not have access to live GHarvest payment and transaction records right now. Please verify directly in your Orders screen and payment history.",
    };
  }

  // Order accepted / confirmed / where is my order
  if (
    /\b(?:has my order been accepted|where is my order|order status|has the farmer confirmed|is my order confirmed|check my order|track my order|track order)\b/i.test(
      folded,
    )
  ) {
    const orderIdMatch = text.match(/\b(?:order\s*#?|#)\s*([A-Za-z0-9-]{3,20})\b/i);
    const orderId = orderIdMatch?.[1];
    const res = adapter.getOrderStatus
      ? adapter.getOrderStatus({ orderId })
      : { status: "unavailable" as const, records: [] };

    if (res.status === "ok" && res.records.length > 0) {
      const rec = res.records[0];
      const confirmedTxt =
        rec.farmerConfirmed === true
          ? "farmer confirmed"
          : rec.farmerConfirmed === false
            ? "waiting for farmer confirmation"
            : "confirmation not recorded";
      return {
        intent: "order_status",
        navTarget: "market",
        slots: { order: rec, source: "platform_record" },
        reply: isTwi
          ? `Order ${rec.orderId}: status ne ${rec.status} (${confirmedTxt})${rec.deliveryNote ? `. ${rec.deliveryNote}` : ""}.`
          : `Order ${rec.orderId} is currently ${rec.status} (${confirmedTxt})${rec.deliveryNote ? `. ${rec.deliveryNote}` : ""}.`,
      };
    }

    return {
      intent: "order_status",
      navTarget: "market",
      slots: { source: "unavailable", ...(orderId ? { order_id: orderId } : {}) },
      reply: isTwi
        ? "Menntumi nnhwɛ wo order status seesei efisɛ GHarvest order records nni connection. Mennyɛ atɔre sɛ maka sɛ wɔagye atom. Mesrɛ wo bue Orders wɔ app no mu na hwɛ."
        : "I cannot check your order status right now because GHarvest order records are not connected. I will not guess whether your order was accepted or confirmed. Please open the Orders section in the app to check live records.",
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// GHarvest Application Guide (Step-by-Step Simple Language)
// ---------------------------------------------------------------------------

interface AppGuideEntry {
  id: string;
  pattern: RegExp;
  navTarget: string | null;
  en: string;
  tw: string;
}

const APP_GUIDES: readonly AppGuideEntry[] = [
  {
    id: "register_farmer",
    pattern: /\b(?:how (?:do i|to)|steps to)\s+(?:register|sign up|join|create (?:an )?account)\s+(?:as\s+)?(?:a\s+)?farmer\b/i,
    navTarget: "profile",
    en: "To register as a farmer: 1) Open Profile. 2) Tap Create Account or Register. 3) Choose Farmer as your role. 4) Enter your name, phone number, and farm location. 5) Save your details. Tell me if you want me to open Profile now.",
    tw: "Sɛ wobɛregister sɛ okuafo: 1) Bue Profile. 2) Mia Register anaa Create Account. 3) Paw Farmer. 4) Fa wo din, phone nɔma, ne baabi a w’afuo wɔ hyɛ mu. 5) Save. Ka kyerɛ me sɛ wopɛ sɛ mebue Profile ma wo.",
  },
  {
    id: "edit_or_remove_listing",
    pattern: /\b(?:how (?:do i|to)|can i)\s+(?:edit|change|update|remove|delete)\s+(?:my |a )?(?:produce )?listing\b/i,
    navTarget: "sell",
    en: "To edit or remove a produce listing: 1) Open your listings inside the Sell or Profile section. 2) Tap the listing you want to update. 3) Choose Edit to change quantity, price, or availability, or choose Remove to take it down. 4) Always confirm before saving changes.",
    tw: "Sɛ wobɛsesa anaa wobɛyi wo produce listing: 1) Bue wo listings wɔ Sell anaa Profile mu. 2) Paw listing no. 3) Paw Edit sɛ wobɛsesa dodow anaa boɔ, anaa Remove sɛ wobɛyi afiri gua so. 4) Confirm ansa na woasave.",
  },
  {
    id: "create_listing",
    pattern: /\b(?:how (?:do i|to)|steps to)\s+(?:create|post|make|add)\s+(?:a )?(?:produce )?listing\b|\bhow (?:do i|to) sell\b/i,
    navTarget: "sell",
    en: "To create a produce listing: 1) Say 'sell' and tell me the crop, quantity, unit, asking price, location, and when it is ready. 2) I will read everything back for you to confirm. 3) Once you confirm, GHarvest submits it when connected. You can start right now by telling me what crop you harvested.",
    tw: "Sɛ wobɛyɛ produce listing: 1) Ka sɛ 'tɔn' na ka nnɔbae, dodow, unit, boɔ, baabi a ɛwɔ, ne berɛ a ɛbɛyɛ krado. 2) Mɛkenkan nyinaa akyerɛ wo ama woaconfirm. 3) Woconfirm wie a na GHarvest de ato gua. Wobɛtumi afi aseɛ seesei.",
  },
  {
    id: "find_buyers_guide",
    pattern: /\b(?:how (?:do i|to)|steps to)\s+find buyers?\b/i,
    navTarget: "market",
    en: "To find buyers: 1) Open Market or tell me what crop you are selling and your location. 2) Kofi checks available buyer records when GHarvest is connected. 3) Read the buyer's crop, location, and requirements before contacting them. I can take you to Market now.",
    tw: "Sɛ wobɛnya buyers: 1) Bue Market anaa ka nnɔbae a wotɔn ne baabi a wowɔ. 2) Kofi bɛhwehwɛ buyer records sɛ connection wɔ hɔ. 3) Hwɛ buyer no location ne nea ɔhwehwɛ ansa na wone no adi nkitaho.",
  },
  {
    id: "register_vehicle",
    pattern: /\b(?:how (?:do i|to)|steps to)\s+(?:register|add|list)\s+(?:my |a )?(?:vehicle|truck|lorry|van|okada|aboboyaa)\b/i,
    navTarget: "transport",
    en: "To register your vehicle as a transporter: 1) Open Profile or Transport. 2) Choose Transporter role if you have not yet. 3) Enter your vehicle type, carrying capacity, and service area. 4) Submit your details for review. Tell me your vehicle type if you want help preparing the details.",
    tw: "Sɛ wobɛregister wo lɔre anaa okada: 1) Bue Profile anaa Transport. 2) Paw Transporter. 3) Fa vehicle type, nneɛma dodow a ɛtumi fa, ne mmeae a woyɛ adwuma. 4) Save na wɔnhwɛ mu.",
  },
  {
    id: "find_transport_guide",
    pattern: /\b(?:how (?:do i|to)|steps to)\s+(?:find|book|arrange|get)\s+(?:a )?(?:transport|transportation|truck|lorry|vehicle)\b/i,
    navTarget: "transport",
    en: "To find transportation: 1) Tell me pickup location, delivery location, quantity, vehicle size, and collection date. 2) Kofi helps match registered transporters once connected. 3) Never assume a truck is booked until you receive a confirmed booking.",
    tw: "Sɛ wobɛnya lɔre: 1) Ka baabi a wɔbɛfa nneɛma no, baabi a wɔbɛkɔ, dodow, lɔre kɛseɛ, ne da a wobɛpɛ. 2) Kofi bɛboa ahwehwɛ transporters a wɔaregister. 3) Mfa sɛ wɔabook lɔre gye sɛ wonya confirmed booking.",
  },
  {
    id: "place_order",
    pattern: /\b(?:how (?:do i|to)|steps to)\s+(?:place|make|send)\s+(?:an )?order\b/i,
    navTarget: "market",
    en: "To place an order: 1) Open Market and search for the crop you need. 2) Check the farmer's quantity, price, and location. 3) Select the quantity you want and review the total carefully. 4) Confirm the order and follow the payment and pickup instructions inside GHarvest.",
    tw: "Sɛ wobɛplace order: 1) Bue Market na hwehwɛ nnɔbae a wohia. 2) Hwɛ dodow, boɔ, ne location. 3) Paw dodow a wopɛ na hwɛ total no yie. 4) Confirm order no na di payment ne pickup akwankyerɛ so.",
  },
  {
    id: "update_account",
    pattern: /\b(?:how (?:do i|to)|steps to)\s+(?:update|edit|change)\s+(?:my )?(?:account|profile|phone|details|role)\b/i,
    navTarget: "profile",
    en: "To update your account: 1) Open Profile. 2) Tap Edit Profile. 3) Update your name, phone number, location, or role. 4) Tap Save to confirm. Say 'open profile' if you want to go there now.",
    tw: "Sɛ wobɛupdate wo account: 1) Bue Profile. 2) Mia Edit Profile. 3) Sesa wo din, phone nɔma, location, anaa role. 4) Mia Save.",
  },
  {
    id: "contact_support",
    pattern: /\b(?:how (?:do i|to)|where (?:can i|do i))\s+(?:contact|reach|call|message)\s+support\b|\bneed support\b|\bcustomer service\b/i,
    navTarget: "settings",
    en: "To contact GHarvest support: 1) Open Settings. 2) Choose Help or Contact Support. 3) Explain your issue clearly and include your order ID if it is about an order or delivery.",
    tw: "Sɛ wobɛkasa akyerɛ GHarvest support: 1) Bue Settings. 2) Paw Help anaa Contact Support. 3) Ka w’asɛm no pefee na fa wo order ID ka ho sɛ ɛfa order ho.",
  },
];

export interface AppGuideMatch {
  id: string;
  reply: string;
  navTarget: string | null;
}

export function matchAppGuide(text: string, language: string): AppGuideMatch | null {
  const folded = normalizeText(text, true);
  const isTwi = language === "tw";
  for (const guide of APP_GUIDES) {
    if (guide.pattern.test(folded)) {
      return {
        id: guide.id,
        navTarget: guide.navTarget,
        reply: isTwi ? guide.tw : guide.en,
      };
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Slower Speech Mode Formatter
// ---------------------------------------------------------------------------

export function detectSpeechRateToggle(text: string): SpeechRate | null {
  const folded = normalizeText(text, true);
  if (
    /\b(?:speak slower|talk slower|explain slowly|say (?:it |that )?slowly|slower please|slow down|slower speech|slow mode|ka no breoo|kasa breoo|breoo)\b/i.test(
      folded,
    )
  ) {
    return "slow";
  }
  if (
    /\b(?:normal speed|speak normally|faster please|fast mode|normal speech|ka no ntem)\b/i.test(
      folded,
    )
  ) {
    return "normal";
  }
  return null;
}

/**
 * Format a reply for slower, clearer spoken delivery for low-literacy or
 * voice-first users: shorter sentences with clean breathing pauses.
 */
export function formatSlowSpeech(text: string): string {
  if (!text) return text;
  return text
    .replace(/;\s*/g, ". ")
    .replace(/,\s*(?=(?:and|or|then|but|so|because|na|anaa|nanso|enti)\b)/gi, ". ")
    .replace(/\s*\|\s*/g, ". ")
    .replace(/\s+/g, " ")
    .replace(/\.\s*\./g, ".")
    .trim();
}

// ---------------------------------------------------------------------------
// Yellow-Leaves Follow-Up Refinement (Safety-First Crop Diagnostics)
// ---------------------------------------------------------------------------

export function isVagueYellowLeavesQuery(text: string): boolean {
  const folded = normalizeText(text, true);
  const hasYellow = /\b(?:yellow|yellowing|pale)\b/i.test(folded);
  const hasLeaf = /\b(?:leaf|leaves|ahahan)\b/i.test(folded);
  if (!hasYellow || !hasLeaf) return false;
  // Already specifies leaf position or mosaic/spot/worm clue → let full diagnostic handle it
  const alreadySpecific =
    /\b(?:bottom|lower|older|top|upper|new|young|tip|mosaic|twisted|curled|mottled|spot|spots|ring|rings|hole|worm|streak)\b/i.test(
      folded,
    );
  return !alreadySpecific;
}

export function extractLeafPosition(
  text: string,
): "bottom" | "top" | "both" | null {
  const folded = normalizeText(text, true);
  if (/\b(?:both|all|everywhere|whole plant|entire)\b/i.test(folded)) return "both";
  if (/\b(?:bottom|lower|old|older|base|down|asee|ase|dedaw)\b/i.test(folded)) return "bottom";
  if (/\b(?:top|upper|new|young|tip|crown|foforo|soro|ti)\b/i.test(folded)) return "top";
  return null;
}

export function buildYellowLeafFollowupReply(
  crop: string | undefined,
  position: "bottom" | "top" | "both",
  language: string,
): string {
  const isTwi = language === "tw";
  const cropLabel = crop || (isTwi ? "wo nnɔbae" : "your plants");

  if (position === "bottom") {
    return isTwi
      ? `Sɛ ${cropLabel} ahahan dedaw a ɛwɔ aseɛ na ɛdi kan yɛ akokɔsradeɛ a, ɛtaa yɛ nitrogen a ɛso sua, nsuo pii a ɛgyina dɔteɛ mu, anaa root stress. Kwan a ɛbɛboa seesei: 1) Hwɛ sɛ dɔteɛ no ayɛ nsuo dodo anaa awo. 2) Fa compost anaa fertilizer a ɛfata di dwuma kakra. 3) Mfa nnuro a ano yɛ den nngu so gye sɛ MoFA agricultural extension officer ahwɛ so.`
      : `Because the older lower leaves on ${cropLabel} are turning yellow first, common possibilities are nitrogen shortage, uneven watering or waterlogging, or early root stress. Safe next steps: 1) Check soil moisture 10 cm deep before watering. 2) Improve drainage if soggy, or apply balanced compost or nitrogen nutrition gently if soil is poor. 3) Because I cannot inspect the farm directly, avoid strong chemical sprays until a qualified MoFA agricultural extension officer checks the plants.`;
  }

  if (position === "top") {
    return isTwi
      ? `Sɛ ${cropLabel} ahahan foforɔ a ɛwɔ soro na ɛdi kan yɛ akokɔsradeɛ a, ɛtumi yɛ micronutrient (te sɛ iron anaa zinc) a ɛso sua, pH haw, anaa mmoawa/virus. Hwɛ sɛ ahahan no atwintwam anaa whiteflies wɔ ase. Mesrɛ wo bisa MoFA agricultural extension officer ansa na wode aduru biara a ano yɛ den agu so.`
      : `Because the new upper leaves on ${cropLabel} are turning yellow first, common possibilities include iron or zinc shortage, soil pH issues, or early pest or virus stress. Safe next steps: 1) Check the undersides of young leaves for whiteflies, aphids, or twisting. 2) Keep watering steady and avoid dumping heavy fertilizer blindly. 3) Since symptoms can overlap, ask a qualified MoFA agricultural extension officer to confirm before applying strong chemicals.`;
  }

  return isTwi
    ? `Sɛ ${cropLabel} ahahan nyinaa yɛ akokɔsradeɛ a, ɛtumi yɛ nsuo haw (nsuo pii anaa ɛkɔm), root damage, anaa yareɛ a afa dua no nyinaa. Hwɛ dɔteɛ no ne ntini no. Sɛ ɛrekɔ so ntɛmntɛm a, frɛ MoFA agricultural extension officer ma wɔnhwɛ ansa na wode aduru biara adi dwuma.`
    : `When yellow leaves appear across the whole ${cropLabel} plant, common possibilities include prolonged waterlogging or drought stress, root damage, poor soil fertility, or systemic disease. Check soil drainage and examine one weak root carefully. Because I cannot be sure from a short description alone, please contact a qualified MoFA agricultural extension officer before applying pesticides or heavy chemicals.`;
}
