from __future__ import annotations

import io
import os
import shutil
import subprocess
import tempfile
import threading
from math import gcd

import numpy as np
import soundfile as sf
from faster_whisper import WhisperModel
from scipy.signal import resample_poly


class KasaASREngine:
    """CPU ASR using the compact Kasa CTranslate2 model."""

    def __init__(self, repo_id: str | None = None) -> None:
        self.repo_id = repo_id or os.getenv(
            "KASA_ASR_REPO", "JOHANNES02/kasaASR-mobile-tiny"
        )
        self._lock = threading.Lock()
        self._model: WhisperModel | None = None
        self._ffmpeg_bin = shutil.which("ffmpeg")

    @property
    def is_loaded(self) -> bool:
        return self._model is not None

    def load(self) -> None:
        if self._model is not None:
            return
        with self._lock:
            if self._model is None:
                self._model = WhisperModel(
                    self.repo_id,
                    device="cpu",
                    compute_type="int8",
                    cpu_threads=min(os.cpu_count() or 4, 8),
                )

    def warmup(self) -> None:
        self.load()
        if self._model is not None:
            segments, _ = self._model.transcribe(
                np.zeros(16000, dtype=np.float32),
                beam_size=1,
            )
            list(segments)

    def _decode_ffmpeg(self, audio_bytes: bytes) -> np.ndarray | None:
        if not self._ffmpeg_bin:
            return None
        try:
            process = subprocess.run(
                [
                    self._ffmpeg_bin,
                    "-hide_banner",
                    "-loglevel",
                    "error",
                    "-i",
                    "pipe:0",
                    "-ac",
                    "1",
                    "-ar",
                    "16000",
                    "-f",
                    "f32le",
                    "pipe:1",
                ],
                input=audio_bytes,
                capture_output=True,
                timeout=8,
                check=True,
            )
        except (OSError, subprocess.SubprocessError):
            return None
        return (
            np.frombuffer(process.stdout, dtype=np.float32)
            if process.stdout
            else None
        )

    def _to_16k_mono(
        self, audio_bytes: bytes, filename: str = "audio.wav"
    ) -> np.ndarray:
        try:
            waveform, sample_rate = sf.read(io.BytesIO(audio_bytes), dtype="float32")
        except (sf.LibsndfileError, ValueError):
            waveform = None
            sample_rate = 0

        if waveform is not None:
            if waveform.ndim > 1:
                waveform = waveform.mean(axis=-1)
            if sample_rate == 16000:
                return waveform.astype(np.float32)
            divisor = gcd(int(sample_rate), 16000)
            return resample_poly(
                waveform, 16000 // divisor, int(sample_rate) // divisor
            ).astype(np.float32)

        ffmpeg_waveform = self._decode_ffmpeg(audio_bytes)
        if ffmpeg_waveform is not None and len(ffmpeg_waveform) > 0:
            return ffmpeg_waveform

        import librosa

        suffix = os.path.splitext(filename)[1] or ".wav"
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=True) as temporary_file:
            temporary_file.write(audio_bytes)
            temporary_file.flush()
            waveform, _ = librosa.load(temporary_file.name, sr=16000, mono=True)
            return waveform.astype(np.float32)

    def audio_metrics(self, audio_bytes: bytes, filename: str) -> dict[str, float]:
        waveform = self._to_16k_mono(audio_bytes, filename)
        peak = float(np.max(np.abs(waveform))) if waveform.size else 0.0
        rms = (
            float(np.sqrt(np.mean(np.square(waveform, dtype=np.float64))))
            if waveform.size
            else 0.0
        )
        return {
            "duration_seconds": len(waveform) / 16000.0,
            "peak": peak,
            "rms": rms,
        }

    def _normalize_and_trim(self, waveform: np.ndarray) -> np.ndarray:
        if len(waveform) == 0:
            return waveform

        waveform = waveform - np.mean(waveform)
        peak = float(np.max(np.abs(waveform)))
        if peak > 1e-5:
            waveform = waveform * min(0.85 / peak, 20.0)

        if len(waveform) < 8000:
            return waveform
        active_indices = np.where(np.abs(waveform) > 0.025)[0]
        if len(active_indices) == 0:
            return waveform
        padding = 4800
        start = max(0, int(active_indices[0]) - padding)
        end = min(len(waveform), int(active_indices[-1]) + padding)
        return waveform[start:end]

    def transcribe(
        self,
        audio_bytes: bytes,
        filename: str = "audio.wav",
        language: str | None = "tw",
    ) -> str:
        self.load()
        waveform = self._normalize_and_trim(
            self._to_16k_mono(audio_bytes, filename=filename)
        )
        if len(waveform) < 1600:
            return ""
        if self._model is None:
            raise RuntimeError("ASR model failed to load.")

        model_language = "en" if language in {"en", "en-GH"} else None
        segments, _ = self._model.transcribe(
            waveform,
            language=model_language,
            beam_size=1,
            vad_filter=True,
        )
        return " ".join(
            segment.text.strip() for segment in segments if segment.text.strip()
        ).strip()
