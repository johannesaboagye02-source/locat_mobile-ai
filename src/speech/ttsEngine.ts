const TWI_ONES: Record<number, string> = {
  0: "hwee",
  1: "baako",
  2: "mmienu",
  3: "mmiɛnsa",
  4: "nnan",
  5: "nnum",
  6: "nsia",
  7: "nson",
  8: "nwɔtwe",
  9: "nkron",
};

const TWI_TENS: Record<number, string> = {
  10: "edu",
  20: "aduonu",
  30: "aduasa",
  40: "aduanan",
  50: "aduonum",
  60: "aduosia",
  70: "aduɔson",
  80: "aduɔwɔtwe",
  90: "aduɔkron",
};

function intToTwi(number: number): string {
  if (number < 0) {
    return `minus ${intToTwi(-number)}`;
  }
  if (number < 10) {
    return TWI_ONES[number];
  }
  if (number < 100) {
    const tens = Math.floor(number / 10) * 10;
    const remainder = number % 10;
    const base = TWI_TENS[tens];
    return remainder === 0 ? base : `${base} ${TWI_ONES[remainder]}`;
  }
  if (number < 1000) {
    const hundreds = Math.floor(number / 100);
    const remainder = number % 100;
    const base = hundreds === 1 ? "ɔha" : `aha${TWI_ONES[hundreds]}`;
    return remainder === 0 ? base : `${base} ne ${intToTwi(remainder)}`;
  }
  return String(number);
}

function createSilentWav(durationMs = 200, sampleRate = 16000): Buffer {
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = Math.max(1, Math.floor((sampleRate * durationMs) / 1000));
  const dataSize = numSamples * numChannels * (bitsPerSample / 8);
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM chunk size
  buffer.writeUInt16LE(1, 20); // PCM format
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);
  // Remaining bytes are already zero-filled (silence)
  return buffer;
}

/**
 * Stubbed 16 kHz Text-to-Speech engine for Node.js runtime.
 *
 * Text normalization and Twi number conversion are ported directly from Python.
 * Waveform synthesis returns a valid silent 16 kHz PCM WAV buffer because the
 * Python ONNX Runtime / HuggingFace `Johannes2020/kasaTTS-mobile` model is
 * unavailable in the Node.js 22 container.
 */
export class KasaTTSEngine {
  static readonly GHANA_ACCENT_LEXICON: Record<string, string> = {
    market: "maakɛt",
    transport: "transpot",
    tomato: "tomato",
    tomatoes: "tomatos",
    camera: "kamera",
    settings: "setings",
    profile: "profael",
    welcome: "akwaaba",
    hello: "akwaaba",
    price: "praes",
    prices: "praes",
    cedis: "sidis",
    ghana: "gaana",
    computer: "komputa",
    location: "lokeshon",
    screen: "skreen",
    account: "akaunt",
    opening: "ɔpening",
    selling: "sɛling",
    home: "fie",
    back: "bak",
  };

  readonly repoId: string;
  private loaded = false;

  constructor(repoId?: string) {
    this.repoId =
      repoId || process.env.KASA_TTS_REPO || "Johannes2020/kasaTTS-mobile";
  }

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    console.warn(
      `[speech.tts] Running Node.js stub for ${this.repoId}; returning silent 16 kHz WAV buffers because Python ONNX TTS model is unavailable in this environment.`,
    );
  }

  warmup(): void {
    this.load();
  }

  normalizeText(text: string): string {
    let cleaned = (text || "").trim().toLowerCase();
    cleaned = cleaned.replace(/gh₵/g, "cedis ").replace(/₵/g, "cedis ");
    cleaned = cleaned.replace(/\bgharvest\b/g, "ji harvest");
    for (const [english, twiBent] of Object.entries(
      KasaTTSEngine.GHANA_ACCENT_LEXICON,
    )) {
      cleaned = cleaned.replace(new RegExp(`\\b${english}\\b`, "g"), twiBent);
    }
    cleaned = cleaned.replace(/\b(\d+)\b/g, (match) =>
      intToTwi(Number.parseInt(match, 10)),
    );
    cleaned = cleaned.replace(/[^a-zɛɔ0-9\s.,!?'-]/g, " ");
    return cleaned.split(/\s+/).filter(Boolean).join(" ");
  }

  /**
   * Convert text into a valid 16,000 Hz mono PCM WAV buffer.
   */
  synthesize(text: string): Buffer {
    this.load();
    const cleaned = this.normalizeText(text);
    if (!cleaned) {
      return Buffer.alloc(0);
    }
    return createSilentWav(200, 16000);
  }
}
