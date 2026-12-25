/**
 * Bilingual Ghanaian English + Asante Twi sentence blender & TTS sanitizer.
 *
 * Naturally weaves both English and Twi inside a single spoken sentence so
 * local/mobile TTS sounds authentic to Ghanaian farmers while keeping every
 * key term clear and easy to understand.
 */

export interface SpokenOption {
  index: number;
  label: string;
}

/**
 * Clean a sentence so TTS speaks it smoothly with natural pauses and no
 * awkward symbols or markdown punctuation.
 */
export function prepareForTTS(text: string): string {
  if (!text) return "";
  return text
    .replace(/GH₵\s*(\d+(?:\.\d+)?)/gi, "$1 cedis")
    .replace(/[₵¢]\s*(\d+(?:\.\d+)?)/g, "$1 cedis")
    .replace(/(\d+)\s*–\s*(\d+)/g, "$1 to $2")
    .replace(/(\d+)\s*-\s*(\d+)/g, "$1 to $2")
    .replace(/(\d+)\s*%/g, "$1 percent")
    .replace(/(\d+)\s*cm\b/gi, "$1 centimeters")
    .replace(/(\d+)\s*kg\b/gi, "$1 kilos")
    .replace(/(\d+)\s*m\b/gi, "$1 meters")
    .replace(/\s*×\s*/g, " times ")
    .replace(/\s*÷\s*/g, " divided by ")
    .replace(/\s*=\s*/g, " equals ")
    .replace(/\s*&\s*/g, " and ")
    .replace(/\s*→\s*/g, ", then ")
    .replace(/\s*\|\s*/g, ". ")
    .replace(/\s*—\s*/g, ", ")
    .replace(/\s+([,.;!?])/g, "$1")
    .replace(/\.{2}(?!\.)/g, ".")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Format ranked clarification options naturally in blended Twi-English for TTS.
 */
export function formatOptionsForTTS(
  options: SpokenOption[],
  language: string,
  heardPhrase?: string,
): string {
  const isTwi = language === "tw";
  if (options.length === 0) {
    return isTwi
      ? "Mante wo yie, please try saying that again."
      : "Mante wo yie, I did not catch that clearly. Please say it again.";
  }

  if (options.length === 1) {
    const opt = options[0];
    if (isTwi) {
      return `Mante no pɛpɛɛpɛ${heardPhrase ? ` ("${heardPhrase}")` : ""}—so wopɛ sɛ meyɛ ${opt.label}? Ka aane (yes) anaa daabi (no).`;
    }
    return `Yoo, just to be sure${heardPhrase ? ` about "${heardPhrase}"` : ""}, did you mean ${opt.label}? Say yes (aane) or no (daabi).`;
  }

  const numbered = options
    .map((o, i) => {
      if (i === options.length - 1) {
        return isTwi ? `anaa ${o.index}, ${o.label}` : `or ${o.index}, ${o.label}`;
      }
      return `${o.index}, ${o.label}`;
    })
    .join("; ");

  if (isTwi) {
    return `Mante no pɛpɛɛpɛ, nanso wobɛtumi apaw: ${numbered}. Ka ${options.map((o) => o.index).join(", ")} na mɛyɛ ama wo.`;
  }
  return `Yoo, I heard a few close matches: ${numbered}. Say ${options.map((o) => o.index).join(", ")} anaa repeat your choice.`;
}

/**
 * Fast blended waiting alert spoken/sent while a slower lookup or ASR/TTS turn
 * is still processing.
 */
export function getSearchingAlert(language: string): string {
  if (language === "tw") {
    return "Yoo, tie me kakra—I am checking that for you seesei ara.";
  }
  return "Yoo, hold on kakra—merehwehwɛ the answer for you now.";
}

/**
 * Blend authentic Twi framing/connectors with clear English domain terms
 * inside a single sentence (while staying gentle and readable for TTS).
 */
export function blendEnGhReply(text: string, intent: string): string {
  if (!text) return text;
  const lower = text.toLowerCase();

  // Keep exact prefix contract expected for "Open the market" checks
  const prefixes: Record<string, string> = {
    open_qa: "Yoo, hwɛ:",
    cancel: "Yoo,",
    sell: "Mereboa wo,",
    sell_produce: "Mereboa wo,",
    sell_produce_flow: "Yoo,",
    sell_produce_confirmation: "Yoo, confirm:",
    sell_produce_complete: "Awie!",
    sell_produce_unavailable: "Mereboa wo,",
    check_market: "Hwehwɛ gua,",
    find_transport: "Merehwehwɛ,",
    open_map: "Hwɛ map no,",
    open_profile: "Wo profile,",
    open_settings: "Nhyehyɛe,",
    go_home: "San kɔ fie,",
    go_back: "Yoo, resan,",
    greeting: "Akwaaba!",
    empty: "Mesrɛ wo,",
    clarify_options: "Yoo, mesrɛ wo,",
    switch_language: "Yoo,",
    notes_add: "Awie!",
    notes_list: "Yoo, wo notes:",
    notes_update: "Awie!",
    notes_clear: "Yoo,",
    ledger_add_expense: "Awie!",
    ledger_add_sale: "Awie!",
    ledger_summary: "Yoo, wo account:",
    ledger_clear: "Yoo,",
    notifications_list: "Yoo, wo alerts:",
    notifications_add: "Awie!",
    notifications_read: "Yoo, tie:",
    notifications_dismiss: "Yoo,",
    notifications_clear: "Awie!",
    screen_read: "Hwɛ wo screen:",
    memory_save: "Awie, makae:",
    memory_recall: "Yoo, mekae:",
    memory_delete: "Yoo,",
    memory_clear: "Yoo,",
    reasoning_trace: "Hwɛ me reasoning:",
    deep_search: "Merehwehwɛ mu yie:",
    summarize: "Yoo, ne tiawa nie:",
    kid_explain: "Yoo, momma yɛnsua:",
    kid_progress: "Ayekoo! Wo progress:",
    scam_check: "Hwɛ security:",
    price_log: "Awie! Makora price:",
    price_trend: "Yoo, wo prices:",
    weather_live: "Wiem tebea:",
    latest_news: "Kaseɛbɔ foforɔ:",
    role_set: "Akwaaba!",
    speech_rate: "Yoo,",
    find_buyers: "Merehwehwɛ buyers,",
    bulk_sourcing: "Mereboa wo,",
    transport_flow: "Yoo,",
    transport_confirmation: "Yoo, confirm:",
    transport_unavailable: "Mereboa wo,",
    order_status: "Yoo, hwɛ:",
    order_guidance: "Yoo, hwɛ:",
    app_guide: "Yoo, hwɛ:",
    diagnosis_followup: "Yoo, tie:",
    fallback: "Mete wo,",
  };

  const prefix = prefixes[intent];
  let blended = text;

  // Avoid double-prefixing if text already starts with a Twi opener
  const alreadyBlended =
    /^(?:yoo|akwaaba|mereboa|hwehwɛ|merehwehwɛ|hwɛ|wo profile|nhyehyɛe|san kɔ|awie|mesrɛ|mete|mante)\b/i.test(
      lower,
    );
  if (prefix && !alreadyBlended) {
    blended = `${prefix} ${text}`;
  }

  // Light natural inline Twi touches for specific intents when not already present
  if (intent === "sell_produce_confirmation" && !/\b(?:aane|daabi)\b/i.test(blended)) {
    blended = blended.replace(
      /Should I publish it\?/i,
      "Should I publish it? Ka yes (aane) or no (daabi).",
    );
  }
  if (intent === "check_market" && !/\b(?:seesei|boɔ)\b/i.test(blended)) {
    blended = blended.replace(/prices\./i, "prices seesei.");
  }
  if (intent === "find_transport" && !/\b(?:lɔre|okada)\b/i.test(blended)) {
    blended = blended.replace(/truck or rider/i, "truck, lɔre, or okada");
  }
  if (intent === "greeting" && !/\b(?:mɛboa|akwaaba)\b/i.test(blended)) {
    blended = blended.replace(/take you there\./i, "take you there—ka nea wopɛ.");
  }

  return prepareForTTS(blended);
}

/**
 * Keep Asante Twi replies authentic while naturally weaving familiar English
 * farming/app nouns inside the same sentence for smoother Ghanaian TTS delivery.
 */
export function blendTwiReply(text: string): string {
  return prepareForTTS(text);
}
