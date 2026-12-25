/**
 * Fast local Scam & Phishing Message Checker tuned for Ghana & everyday SMS/WhatsApp.
 *
 * Flags fake MoMo alerts, PIN/OTP theft attempts, prize/lottery scams, urgency
 * pressure, advance-fee requests, and suspicious shortened or spoofed links.
 * Zero external API calls.
 */

export interface ScamCheckResult {
  riskLevel: "high" | "medium" | "low";
  score: number;
  redFlags: string[];
  safeActions: string[];
  spokenSummary: string;
}

interface Rule {
  id: string;
  pattern: RegExp;
  weight: number;
  flag: string;
}

const SCAM_RULES: Rule[] = [
  {
    id: "pin_otp_request",
    pattern: /\b(?:share|send|read|give|tell|enter|reply(?: with)?|confirm|type)\b.{0,35}\b(?:pin|otp|verification code|secret code|momo pin|password|passcode|cvv|4[- ]?digit code)\b/i,
    weight: 45,
    flag: "Asks for your private PIN, OTP code, or password.",
  },
  {
    id: "fake_prize",
    pattern: /\b(?:congratulations|you(?:'ve| have) won|winner|lottery|lucky draw|free prize|claim your (?:prize|reward|bonus|cash)|mtn promo|telecel promo|airteltigo promo|ghs?\s*\d{3,}.*won)\b/i,
    weight: 32,
    flag: "Promises an unexpected prize, promo win, or free cash.",
  },
  {
    id: "urgency_threat",
    pattern: /\b(?:urgent|immediately|right now|within \d+ (?:min|mins|minutes|hours|hrs)|account (?:will be |has been )?(?:blocked|suspended|closed|locked)|final warning|act now|expires? today)\b/i,
    weight: 22,
    flag: "Uses urgency or threats to rush you into acting quickly.",
  },
  {
    id: "advance_fee",
    pattern: /\b(?:send|pay|transfer|deposit)\b.{0,30}\b(?:processing fee|clearance fee|delivery fee|registration fee|unlock fee|small fee|tax first|to release|to receive)\b/i,
    weight: 35,
    flag: "Asks you to pay an upfront fee to unlock money or a prize.",
  },
  {
    id: "momo_reversal_trick",
    pattern: /\b(?:sent (?:you )?(?:money|cash|momo) by mistake|wrong number|accidentally transferred|please send (?:it )?back|refund.*momo)\b/i,
    weight: 30,
    flag: "Looks like a fake MoMo reversal trick (common scam using fake SMS).",
  },
  {
    id: "impersonation",
    pattern: /\b(?:mtn official|momo agent|bank of ghana|gcb|ecobank|stanbic|fidelity|telecel|vodafone|revenue authority|gra official|police|customs)\b/i,
    weight: 16,
    flag: "Claims to be an official bank, telco, or government agency — verify separately.",
  },
  {
    id: "off_platform_contact",
    pattern: /\b(?:call|whatsapp|text)\s+(?:only\s+)?(?:\+?233|0)\d{8,9}\b/i,
    weight: 12,
    flag: "Tells you to contact a personal phone number directly.",
  },
  {
    id: "suspicious_url",
    pattern: /https?:\/\/(?:bit\.ly|tinyurl\.com|rb\.gy|t\.co|goo\.gl|cutt\.ly|shorturl\.at|\d{1,3}(?:\.\d{1,3}){3}|[^\s/]*\.(?:xyz|top|click|gq|tk|ml|cf|loan|win|buzz))\b/i,
    weight: 30,
    flag: "Contains a shortened, raw-IP, or high-risk web link.",
  },
  {
    id: "insecure_http_link",
    pattern: /\bhttp:\/\/[^\s]+/i,
    weight: 12,
    flag: "Contains an unencrypted http:// link.",
  },
  {
    id: "fake_job_easy_money",
    pattern: /\b(?:earn|make)\s+(?:gh₵|gh¢|ghc|₵|\$)?\s*\d{3,}\s*(?:daily|a day|per day|weekly)\b.{0,30}\b(?:no experience|from home|easy job|whatsapp)\b/i,
    weight: 28,
    flag: "Promises unusually high 'easy money' daily income.",
  },
];

export function checkScamMessage(
  rawMessage: string,
  language = "en-GH",
): ScamCheckResult {
  const text = (rawMessage || "").trim();
  const isTwi = language === "tw";
  const redFlags: string[] = [];
  let score = 0;

  for (const rule of SCAM_RULES) {
    if (rule.pattern.test(text)) {
      score += rule.weight;
      redFlags.push(rule.flag);
    }
  }

  // Extra check: money symbol + exclamation marks + ALL CAPS shoutiness
  const letters = text.replace(/[^a-zA-Z]/g, "");
  const upperRatio =
    letters.length >= 12
      ? text.replace(/[^A-Z]/g, "").length / letters.length
      : 0;
  if (upperRatio > 0.55) {
    score += 10;
    redFlags.push("Uses heavy ALL-CAPS shouting, common in spam/scam alerts.");
  }

  // Fake SMS balance alert pattern (claims money received with no real MoMo app balance check)
  if (/\b(?:you have received|payment received|credited)\b/i.test(text) && /\b(?:ghs|gh₵|ghc|₵)\b/i.test(text) && /(?:\+?233|0)\d{8,9}/.test(text)) {
    score += 18;
    redFlags.push("Claims payment received while referencing a phone number — always dial *170# or open your MoMo app directly to verify.");
  }

  score = Math.min(100, score);
  const riskLevel: ScamCheckResult["riskLevel"] =
    score >= 45 ? "high" : score >= 20 ? "medium" : "low";

  const safeActions =
    riskLevel === "high"
      ? [
          "Do NOT reply, click any link, or share your PIN/OTP code.",
          "Check your real MoMo balance directly by dialing *170# (or your bank's official app).",
          "Block and report the sender number, or confirm with MTN/Telecel/your bank in person.",
        ]
      : riskLevel === "medium"
        ? [
            "Pause before acting or sending money.",
            "Verify directly using an official number you already trust (never the number inside the message).",
            "Do not tap links until you confirm the sender.",
          ]
        : [
            "No obvious scam patterns matched, but still never share PINs, OTPs, or passwords.",
            "Always confirm money transfers inside your official wallet or bank app.",
          ];

  const spokenSummary =
    riskLevel === "high"
      ? isTwi
        ? `Kɔkɔbɔ! Wei yɛ scam risk KƐSEƐ (${score}/100). Red flag: ${redFlags[0]} Mmfa wo PIN anaa OTP mma obiara, na mmia link no so!`
        : `Warning! High scam risk (${score}/100). Main flag: ${redFlags[0]} Do NOT reply, tap links, or share your PIN or OTP.`
      : riskLevel === "medium"
        ? isTwi
          ? `Hwɛ yie! Wei wɔ scam risk mfinimfini (${score}/100): ${redFlags[0]} Hwɛ mu yie wɔ official app anaa *170# so ansa.`
          : `Caution: medium scam risk (${score}/100). ${redFlags[0]} Verify independently before acting.`
        : isTwi
          ? `Risk no sua (${score}/100) — menhunu scam pattern pɔtee biara, nanso daa kora wo MoMo PIN ne OTP yie.`
          : `Low risk (${score}/100) — no major scam signs found, but still never share your PIN or OTP.`;

  return {
    riskLevel,
    score,
    redFlags,
    safeActions,
    spokenSummary,
  };
}
