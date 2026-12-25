from __future__ import annotations

import io
import os
import re
import threading

import numpy as np
import onnxruntime as ort
import soundfile as sf
from huggingface_hub import snapshot_download
from transformers import VitsTokenizer

_TWI_ONES = {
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
}

_TWI_TENS = {
    10: "edu",
    20: "aduonu",
    30: "aduasa",
    40: "aduanan",
    50: "aduonum",
    60: "aduosia",
    70: "aduɔson",
    80: "aduɔwɔtwe",
    90: "aduɔkron",
}


def _int_to_twi(number: int) -> str:
    if number < 0:
        return f"minus {_int_to_twi(-number)}"
    if number < 10:
        return _TWI_ONES[number]
    if number < 100:
        tens, remainder = divmod(number, 10)
        base = _TWI_TENS[tens * 10]
        return base if remainder == 0 else f"{base} {_TWI_ONES[remainder]}"
    if number < 1000:
        hundreds, remainder = divmod(number, 100)
        base = "ɔha" if hundreds == 1 else f"aha{_TWI_ONES[hundreds]}"
        return base if remainder == 0 else f"{base} ne {_int_to_twi(remainder)}"
    return str(number)


class KasaTTSEngine:
    """Standalone 16 kHz Text-to-Speech engine."""

    GHANA_ACCENT_LEXICON = {
        "market": "maakɛt",
        "transport": "transpot",
        "tomato": "tomato",
        "tomatoes": "tomatos",
        "camera": "kamera",
        "settings": "setings",
        "profile": "profael",
        "welcome": "akwaaba",
        "hello": "akwaaba",
        "price": "praes",
        "prices": "praes",
        "cedis": "sidis",
        "ghana": "gaana",
        "computer": "komputa",
        "location": "lokeshon",
        "screen": "skreen",
        "account": "akaunt",
        "opening": "ɔpening",
        "selling": "sɛling",
        "home": "fie",
        "back": "bak",
    }

    def __init__(self, repo_id: str | None = None) -> None:
        self.repo_id = repo_id or os.getenv(
            "KASA_TTS_REPO", "Johannes2020/kasaTTS-mobile"
        )
        self._lock = threading.Lock()
        self._tokenizer: VitsTokenizer | None = None
        self._session: ort.InferenceSession | None = None

    @property
    def is_loaded(self) -> bool:
        return self._session is not None and self._tokenizer is not None

    def _build_session_options(self) -> ort.SessionOptions:
        options = ort.SessionOptions()
        options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        options.intra_op_num_threads = min(os.cpu_count() or 4, 8)
        options.inter_op_num_threads = 1
        options.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        return options

    def load(self) -> None:
        if self.is_loaded:
            return
        with self._lock:
            if not self.is_loaded:
                model_dir = snapshot_download(repo_id=self.repo_id)
                tokenizer = VitsTokenizer.from_pretrained(model_dir)
                session = ort.InferenceSession(
                    os.path.join(model_dir, "model_quantized.onnx"),
                    sess_options=self._build_session_options(),
                    providers=["CPUExecutionProvider"],
                )
                self._tokenizer = tokenizer
                self._session = session

    def warmup(self) -> None:
        self.load()
        if self._session is not None and self._tokenizer is not None:
            inputs = self._tokenizer(text="akwaaba ", return_tensors="np")
            self._session.run(
                ["waveform"],
                {
                    "input_ids": inputs["input_ids"].astype("int64"),
                    "attention_mask": inputs["attention_mask"].astype("int64"),
                },
            )

    def normalize_text(self, text: str) -> str:
        cleaned = (text or "").strip().lower()
        cleaned = cleaned.replace("gh₵", "cedis ").replace("₵", "cedis ")
        cleaned = re.sub(r"\bgharvest\b", "ji harvest", cleaned)
        for english, twi_bent in self.GHANA_ACCENT_LEXICON.items():
            cleaned = re.sub(
                rf"\b{re.escape(english)}\b",
                twi_bent,
                cleaned,
            )
        cleaned = re.sub(
            r"\b(\d+)\b", lambda match: _int_to_twi(int(match.group(1))), cleaned
        )
        cleaned = re.sub(r"[^a-zɛɔ0-9\s.,!?'-]", " ", cleaned)
        return " ".join(cleaned.split())

    def synthesize(self, text: str) -> bytes:
        self.load()
        cleaned = self.normalize_text(text)
        if not cleaned:
            return b""
        if self._tokenizer is None or self._session is None:
            raise RuntimeError("TTS model failed to load.")

        chunks = [
            part.strip() for part in re.split(r"(?<=[.!?])\s+", cleaned) if part.strip()
        ]
        waveforms: list[np.ndarray] = []
        for chunk in chunks:
            inputs = self._tokenizer(text=chunk + " ", return_tensors="np")
            waveform = self._session.run(
                ["waveform"],
                {
                    "input_ids": inputs["input_ids"].astype("int64"),
                    "attention_mask": inputs["attention_mask"].astype("int64"),
                },
            )[0].squeeze()
            if waveform.ndim == 0:
                continue
            waveforms.append(waveform.astype(np.float32))
            if len(chunks) > 1:
                waveforms.append(np.zeros(int(16000 * 0.08), dtype=np.float32))

        if not waveforms:
            return b""

        buffer = io.BytesIO()
        sf.write(buffer, np.concatenate(waveforms), samplerate=16000, format="WAV")
        return buffer.getvalue()
