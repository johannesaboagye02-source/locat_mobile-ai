import { pythonSpeechWorker } from "./pythonWorker.js";

export class KasaTTSEngine {
  readonly repoId: string;

  constructor(repoId?: string) {
    this.repoId =
      repoId || process.env.KASA_TTS_REPO || "Johannes2020/kasaTTS-mobile";
  }

  get available(): boolean {
    return pythonSpeechWorker.connected;
  }

  get status(): "unavailable" | "available" | "ready" {
    return pythonSpeechWorker.ttsStatus;
  }

  warmup(): Promise<unknown> {
    return pythonSpeechWorker.request("warmup_tts", {}, 900_000);
  }

  async synthesize(text: string): Promise<Buffer> {
    const encodedAudio = await pythonSpeechWorker.request<string>("synthesize", {
      text,
    });
    return Buffer.from(encodedAudio, "base64");
  }
}
