import { pythonSpeechWorker } from "./pythonWorker.js";

interface AudioMetrics {
  duration_seconds: number;
  peak: number;
  rms: number;
}

export class KasaASREngine {
  readonly repoId: string;

  constructor(repoId?: string) {
    this.repoId =
      repoId || process.env.KASA_ASR_REPO || "JOHANNES02/kasaASR-mobile-tiny";
  }

  get available(): boolean {
    return pythonSpeechWorker.connected;
  }

  get status(): "unavailable" | "available" | "ready" {
    return pythonSpeechWorker.asrStatus;
  }

  warmup(): Promise<unknown> {
    return pythonSpeechWorker.request("warmup_asr", {}, 900_000);
  }

  audioMetrics(
    audioBytes: Buffer,
    filename = "audio.wav",
  ): Promise<AudioMetrics> {
    return pythonSpeechWorker.request<AudioMetrics>("audio_metrics", {
      audio_base64: audioBytes.toString("base64"),
      filename,
    });
  }

  transcribe(
    audioBytes: Buffer,
    filename = "audio.wav",
    language: string | null = "tw",
  ): Promise<string> {
    return pythonSpeechWorker.request<string>("transcribe", {
      audio_base64: audioBytes.toString("base64"),
      filename,
      language,
    });
  }
}
