from __future__ import annotations

import importlib.util
import io
import os
import shutil
import subprocess
import sys
import tempfile
import threading
from math import gcd
from typing import Any, Callable

import numpy as np
import onnxruntime as ort
import soundfile as sf
from huggingface_hub import snapshot_download
from scipy.signal import resample_poly
from transformers import AutoProcessor


class KasaASREngine:
    """CPU Automatic Speech Recognition using the Kasa mobile ONNX model."""

    def __init__(self, repo_id: str | None = None) -> None:
        self.repo_id = repo_id or os.getenv(
            "KASA_ASR_REPO", "JOHANNES02/kasaASR-mobile"
        )
        self._lock = threading.Lock()
        self._processor: Any | None = None
        self._session: ort.InferenceSession | None = None
        self._postprocess_fn: Callable[[str], str] | None = None
        self._ffmpeg_bin = shutil.which("ffmpeg")

    def _build_session_options(self) -> ort.SessionOptions:
        options = ort.SessionOptions()
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        options.intra_op_num_threads = min(os.cpu_count() or 4, 8)
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        return options

    def _load_repo_postprocessor(self, model_dir: str) -> None:
        if model_dir not in sys.path:
            sys.path.insert(0, model_dir)

        number_path = os.path.join(model_dir, "kasa_numbers.py")
        postprocess_path = os.path.join(model_dir, "kasa_postprocess.py")
        number_fn = self._load_postprocess_function(
            number_path, "kasa_numbers", "words_to_digits"
        )
        postprocess_fn = self._load_postprocess_function(
            postprocess_path, "kasa_postprocess", "postprocess_v2"
        )

        if number_fn is not None or postprocess_fn is not None:

            def combined(text: str) -> str:
                if number_fn is not None:
                    text = number_fn(text, lang="auto")
                if postprocess_fn is not None:
                    text = postprocess_fn(text)
                return text

            self._postprocess_fn = combined

    @staticmethod
    def _load_postprocess_function(
        path: str, module_name: str, function_name: str
    ) -> Callable[..., str] | None:
        if not os.path.exists(path):
            return None
        spec = importlib.util.spec_from_file_location(module_name, path)
        if spec is None or spec.loader is None:
            raise ImportError(f"Unable to load ASR postprocessor: {path}")
        module = importlib.util.module_from_spec(spec)
        sys.modules[module_name] = module
        spec.loader.exec_module(module)
        function = getattr(module, function_name, None)
        if not callable(function):
            raise ImportError(f"{path} does not define {function_name}()")
        return function

    def load(self) -> None:
        if self._session is not None:
            return
        with self._lock:
            if self._session is None:
                model_dir = (
                    self.repo_id
                    if os.path.isdir(self.repo_id)
                    else snapshot_download(repo_id=self.repo_id)
                )
                self._load_repo_postprocessor(model_dir)
                self._processor = AutoProcessor.from_pretrained(model_dir)
                self._session = ort.InferenceSession(
                    os.path.join(model_dir, "model_quantized.onnx"),
                    sess_options=self._build_session_options(),
                    providers=["CPUExecutionProvider"],
                )

    def warmup(self) -> None:
        """Pre-load model weights and run a short inference."""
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

    def _normalize_and_trim(self, waveform: np.ndarray) -> np.ndarray:
        if len(waveform) == 0:
            return waveform

        waveform = waveform - np.mean(waveform)
        peak = float(np.max(np.abs(waveform)))
        if peak > 1e-5:
            gain = min(0.85 / peak, 20.0)
            waveform = waveform * gain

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
        """Transcribe raw audio; language is accepted for server API compatibility."""
        self.load()
        waveform = self._to_16k_mono(audio_bytes, filename=filename)
        waveform = self._normalize_and_trim(waveform)
        if len(waveform) < 1600:
            return ""

        inputs = self._processor(waveform, sampling_rate=16000, return_tensors="np")
        logits = self._session.run(
            ["logits"],
            {
                "input_features": inputs["input_features"].astype("float32"),
                "attention_mask": inputs["attention_mask"].astype("int32"),
            },
        )[0]
        raw_text = self._processor.batch_decode(
            np.argmax(logits, axis=-1), skip_special_tokens=True
        )[0].strip()

        if raw_text and self._postprocess_fn is not None:
            return self._postprocess_fn(raw_text).strip()
        return raw_text
