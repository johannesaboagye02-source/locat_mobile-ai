from __future__ import annotations

import io
import os
import shutil
import subprocess
import tempfile
import threading
from math import gcd

import numpy as np
import onnxruntime as ort
import soundfile as sf
from huggingface_hub import snapshot_download
from scipy.signal import resample_poly
from transformers import AutoProcessor


class KasaASREngine:
    """Standalone Automatic Speech Recognition engine."""

    def __init__(self, repo_id: str | None = None) -> None:
        self.repo_id = repo_id or os.getenv(
            "KASA_ASR_REPO", "Johannes2020/kasaASR-mobile"
        )
        self._lock = threading.Lock()
        self._processor = None
        self._session: ort.InferenceSession | None = None
        self._ffmpeg_bin = shutil.which("ffmpeg")

    def _build_session_options(self) -> ort.SessionOptions:
        options = ort.SessionOptions()
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        options.intra_op_num_threads = min(os.cpu_count() or 4, 8)
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        return options

    def load(self) -> None:
        if self._session is not None:
            return
        with self._lock:
            if self._session is None:
                model_dir = snapshot_download(repo_id=self.repo_id)
                self._processor = AutoProcessor.from_pretrained(model_dir)
                self._session = ort.InferenceSession(
                    os.path.join(model_dir, "model_quantized.onnx"),
                    sess_options=self._build_session_options(),
                    providers=["CPUExecutionProvider"],
                )

    def warmup(self) -> None:
        """Pre-load weights and run a dummy one-second pass."""
        self.load()
        if self._session is not None and self._processor is not None:
            dummy = np.zeros(16000, dtype=np.float32)
            inputs = self._processor(dummy, sampling_rate=16000, return_tensors="np")
            self._session.run(
                ["logits"],
                {
                    "input_features": inputs["input_features"].astype("float32"),
                    "attention_mask": inputs["attention_mask"].astype("int32"),
                },
            )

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

    def _trim_silence(
        self, waveform: np.ndarray, threshold: float = 0.008
    ) -> np.ndarray:
        if len(waveform) < 3200:
            return waveform
        active_indices = np.where(np.abs(waveform) > threshold)[0]
        if len(active_indices) == 0:
            return waveform
        padding = 1600
        start = max(0, int(active_indices[0]) - padding)
        end = min(len(waveform), int(active_indices[-1]) + padding)
        return waveform[start:end]

    def transcribe(self, audio_bytes: bytes, filename: str = "audio.wav") -> str:
        """Transcribe raw audio bytes into text."""
        self.load()
        waveform = self._to_16k_mono(audio_bytes, filename=filename)
        waveform = self._trim_silence(waveform)
        if len(waveform) < 800:
            return ""

        inputs = self._processor(waveform, sampling_rate=16000, return_tensors="np")
        logits = self._session.run(
            ["logits"],
            {
                "input_features": inputs["input_features"].astype("float32"),
                "attention_mask": inputs["attention_mask"].astype("int32"),
            },
        )[0]
        return self._processor.batch_decode(np.argmax(logits, axis=-1))[0].strip()
