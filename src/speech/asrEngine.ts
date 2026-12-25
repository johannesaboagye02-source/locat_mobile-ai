/**
 * Stubbed ASR engine for Node.js runtime.
 *
 * The original Python implementation uses ONNX Runtime, HuggingFace
 * transformers, soundfile, librosa, and ffmpeg to run the
 * `JOHANNES02/kasaASR-mobile` model. Those Python ML dependencies are not
 * available in the Node.js 22 container.
 */
export class KasaASREngine {
  readonly repoId: string;
  private loaded = false;
  private warned = false;

  constructor(repoId?: string) {
    this.repoId =
      repoId || process.env.KASA_ASR_REPO || "JOHANNES02/kasaASR-mobile";
  }

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    console.warn(
      `[speech.asr] Running Node.js stub for ${this.repoId}; Python ONNX ASR model is unavailable in this environment.`,
    );
  }

  warmup(): void {
    this.load();
  }

  /**
   * Stub helper matching the original `_to_16k_mono` signature.
   */
  to16kMono(_audioBytes: Buffer, _filename = "audio.wav"): Float32Array {
    return new Float32Array(0);
  }

  /**
   * Returns an empty transcript because the Python ONNX ASR runtime is stubbed.
   */
  transcribe(
    _audioBytes: Buffer,
    _filename = "audio.wav",
    _language: string | null = "tw",
  ): string {
    this.load();
    if (!this.warned) {
      this.warned = true;
      console.warn(
        "[speech.asr] transcribe() called on stub — returning empty transcript. Use text chat or connect a live ASR service.",
      );
    }
    return "";
  }
}
