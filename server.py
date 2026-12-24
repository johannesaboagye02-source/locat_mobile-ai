from __future__ import annotations

import asyncio
import base64
import binascii
import json
import logging
import os
import re
import threading
import time
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from uuid import uuid4

import numpy as np
from fastapi import (
    FastAPI,
    File,
    Form,
    HTTPException,
    UploadFile,
    WebSocket,
    WebSocketDisconnect,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from pydantic import BaseModel, Field
from starlette.websockets import WebSocketState

from ai import AIActionResponse, KofiConversationEngine
from speech import KasaASREngine, KasaTTSEngine

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("locat.live_server")

asr = KasaASREngine()
tts = KasaTTSEngine()
ai = KofiConversationEngine()

MAX_AUDIO_BYTES = 8 * 1024 * 1024
MAX_BASE64_CHARS = 4 * ((MAX_AUDIO_BYTES + 2) // 3)
ALLOWED_AUDIO_FORMATS = {"wav", "m4a", "mp3", "mp4", "aac", "webm", "ogg"}
WARMUP_ON_START = os.getenv("WARMUP_ON_START", "true").lower() in {
    "1",
    "true",
    "yes",
}
ASR_DEBUG_AUDIO = os.getenv("ASR_DEBUG_AUDIO", "false").lower() in {
    "1",
    "true",
    "yes",
}
ASR_DEBUG_AUDIO_DIR = Path(os.getenv("ASR_DEBUG_AUDIO_DIR", "/tmp"))
models_warmed_up = False
_ai_session_locks: dict[str, threading.Lock] = {}
_ai_session_locks_guard = threading.Lock()


def _save_debug_audio(path: Path, raw_audio: bytes) -> None:
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(descriptor, "wb") as debug_file:
        os.fchmod(debug_file.fileno(), 0o600)
        debug_file.write(raw_audio)


def _split_sentences(text: str) -> list[str]:
    cleaned = text.strip()
    if not cleaned:
        return []
    parts = [part.strip() for part in re.split(r"(?<=[.!?])\s+", cleaned) if part.strip()]
    return parts or [cleaned]


def _action_payload(action: AIActionResponse) -> dict[str, Any]:
    return {
        "reply": action.spoken_reply,
        "language": action.language,
        "intent": action.intent,
        "nav_target": action.nav_target,
        "slots": action.slots,
        "expects_followup": action.expects_followup,
    }


def _respond(message: str, session_id: str, language: str) -> AIActionResponse:
    with _ai_session_locks_guard:
        session_lock = _ai_session_locks.setdefault(session_id, threading.Lock())
    with session_lock:
        return ai.respond(
            message,
            session_id=session_id,
            language_hint=language,
        )


@asynccontextmanager
async def lifespan(_: FastAPI):
    global models_warmed_up
    models_warmed_up = False
    if WARMUP_ON_START:
        logger.info("Warming up Kasa ASR and TTS models...")
        await asyncio.gather(
            asyncio.to_thread(asr.warmup),
            asyncio.to_thread(tts.warmup),
        )
        models_warmed_up = True
        logger.info("Speech models ready.")
    yield


app = FastAPI(
    title="Live Voice Navigation Server",
    version="1.0.0",
    lifespan=lifespan,
)

configured_origins = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ORIGINS", "http://localhost:3000,http://127.0.0.1:3000"
    ).split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=configured_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "Authorization"],
)


class ChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=4000)
    session_id: str = Field(default="default", min_length=1, max_length=128)
    language: str = Field(default="tw", min_length=2, max_length=16)


class TTSIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


@app.get("/", response_class=HTMLResponse)
async def serve_test_ui() -> HTMLResponse:
    html_file = Path(__file__).parent / "test_ui.html"
    return HTMLResponse(html_file.read_text(encoding="utf-8"))


@app.get("/health")
async def health() -> dict[str, Any]:
    return {
        "status": "ok",
        "models_warmed_up": models_warmed_up,
        "modules": ["speech.asr", "speech.tts", "ai.conversation"],
    }


@app.post("/api/v1/chat")
async def chat_turn(body: ChatIn) -> dict[str, Any]:
    message = body.message.strip()
    session_id = body.session_id.strip()
    language = body.language.strip()
    if not message:
        raise HTTPException(status_code=422, detail="Message must not be empty.")
    if not session_id:
        raise HTTPException(status_code=422, detail="Session ID must not be empty.")
    if language not in {"tw", "en-GH"}:
        raise HTTPException(status_code=422, detail="Language must be 'tw' or 'en-GH'.")
    action = await asyncio.to_thread(
        _respond,
        message,
        session_id,
        language,
    )
    return _action_payload(action)


@app.post("/api/v1/tts")
async def tts_turn(body: TTSIn) -> dict[str, str]:
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="Text must not be empty.")
    wav_bytes = await asyncio.to_thread(tts.synthesize, text)
    if not wav_bytes:
        raise HTTPException(status_code=500, detail="TTS returned no audio.")
    return {
        "audio_base64": base64.b64encode(wav_bytes).decode("ascii"),
        "mime_type": "audio/wav",
    }


@app.post("/api/v1/voice")
async def voice_turn(
    audio: UploadFile = File(...),
    session_id: str = Form("default"),
    language: str = Form("tw"),
) -> dict[str, Any]:
    raw_audio = await audio.read(MAX_AUDIO_BYTES + 1)
    if not raw_audio:
        raise HTTPException(status_code=422, detail="Empty audio upload.")
    if len(raw_audio) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="Audio upload exceeds the size limit.")
    session_id = session_id.strip()
    language = language.strip()
    if not session_id or len(session_id) > 128:
        raise HTTPException(status_code=422, detail="Invalid session ID.")
    if language not in {"tw", "en-GH"}:
        raise HTTPException(status_code=422, detail="Language must be 'tw' or 'en-GH'.")

    extension = os.path.splitext(audio.filename or "turn.wav")[1].lower().lstrip(".")
    audio_format = extension if extension in ALLOWED_AUDIO_FORMATS else "wav"
    transcript = await asyncio.to_thread(
        asr.transcribe, raw_audio, f"turn.{audio_format}", language
    )
    action = await asyncio.to_thread(
        _respond,
        transcript,
        session_id,
        language,
    )
    wav_bytes = await asyncio.to_thread(tts.synthesize, action.spoken_reply)
    if not wav_bytes:
        raise HTTPException(status_code=500, detail="TTS returned no audio.")

    return {
        "transcript": transcript,
        **_action_payload(action),
        "audio_base64": base64.b64encode(wav_bytes).decode("ascii"),
        "mime_type": "audio/wav",
    }


class LiveCallSession:
    def __init__(
        self, session_id: str | None = None, language: str = "tw"
    ) -> None:
        self.session_id = session_id or f"live_{uuid4().hex}"
        self.language = language
        self.generation = 0
        self.active_task: asyncio.Task[None] | None = None

    def interrupt(self) -> None:
        self.generation += 1
        if self.active_task is not None and not self.active_task.done():
            self.active_task.cancel()


@app.websocket("/ws/live-voice")
async def live_voice_ws(websocket: WebSocket) -> None:
    """Accept audio turns and stream spoken replies as sentence-sized WAV chunks."""
    origin = websocket.headers.get("origin")
    parsed_origin = urlsplit(origin) if origin else None
    expected_scheme = "https" if websocket.url.scheme == "wss" else "http"
    same_origin = (
        parsed_origin is not None
        and parsed_origin.scheme == expected_scheme
        and parsed_origin.netloc == websocket.headers.get("host")
    )
    if (
        origin
        and not same_origin
        and "*" not in configured_origins
        and origin not in configured_origins
    ):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    session = LiveCallSession()
    send_lock = asyncio.Lock()

    async def send_event(event: dict[str, Any]) -> None:
        async with send_lock:
            await websocket.send_json(event)

    await send_event({"type": "ready", "session_id": session.session_id})

    async def handle_turn(audio_b64: str, audio_format: str, generation: int) -> None:
        try:
            raw_audio = base64.b64decode(audio_b64, validate=True)
            if not raw_audio:
                raise ValueError("Audio payload is empty.")
            if len(raw_audio) > MAX_AUDIO_BYTES:
                raise ValueError("Audio payload exceeds the size limit.")

            if ASR_DEBUG_AUDIO:
                debug_path = ASR_DEBUG_AUDIO_DIR / f"last_browser_turn.{audio_format}"
                try:
                    await asyncio.to_thread(_save_debug_audio, debug_path, raw_audio)
                except OSError:
                    logger.exception("Could not save debug audio to %s.", debug_path)

                waveform = await asyncio.to_thread(
                    asr._to_16k_mono, raw_audio, f"turn.{audio_format}"
                )
                peak = float(np.max(np.abs(waveform))) if waveform.size else 0.0
                rms = (
                    float(np.sqrt(np.mean(np.square(waveform, dtype=np.float64))))
                    if waveform.size
                    else 0.0
                )
                logger.info(
                    "BROWSER TURN: %d bytes | %.2f sec | peak=%.4f | rms=%.4f",
                    len(raw_audio),
                    len(waveform) / 16000.0,
                    peak,
                    rms,
                )

            inference_started = time.perf_counter()
            transcript = await asyncio.to_thread(
                asr.transcribe,
                raw_audio,
                f"turn.{audio_format}",
                session.language,
            )
            if ASR_DEBUG_AUDIO:
                logger.info(
                    "ASR OUTPUT: %.2fs | %r",
                    time.perf_counter() - inference_started,
                    transcript,
                )
            if generation != session.generation:
                return

            action = await asyncio.to_thread(
                _respond,
                transcript,
                session.session_id,
                session.language,
            )
            if generation != session.generation:
                return
            session.language = action.language

            await send_event(
                {
                    "type": "transcript",
                    "text": transcript,
                    "language": action.language,
                }
            )
            await send_event({"type": "ai_action", **_action_payload(action)})

            sentences = _split_sentences(action.spoken_reply)
            for index, sentence in enumerate(sentences):
                if generation != session.generation:
                    return
                wav_bytes = await asyncio.to_thread(tts.synthesize, sentence)
                if generation != session.generation:
                    return
                if not wav_bytes:
                    raise RuntimeError("TTS returned no audio for a reply sentence.")
                await send_event(
                    {
                        "type": "audio_chunk",
                        "index": index,
                        "is_last": index == len(sentences) - 1,
                        "audio_base64": base64.b64encode(wav_bytes).decode("ascii"),
                        "mime_type": "audio/wav",
                    }
                )

            if generation == session.generation:
                await send_event({"type": "turn_complete"})
        except asyncio.CancelledError:
            logger.info("Turn %s cancelled by user barge-in.", generation)
        except (binascii.Error, ValueError) as error:
            logger.warning("Rejected invalid audio in turn %s: %s", generation, error)
            if generation == session.generation:
                await send_event({"type": "error", "detail": str(error)})
        except Exception:
            logger.exception("Failed to process live voice turn %s.", generation)
            if (
                generation == session.generation
                and websocket.client_state == WebSocketState.CONNECTED
            ):
                try:
                    await send_event(
                        {"type": "error", "detail": "Unable to process audio turn."}
                    )
                except (RuntimeError, WebSocketDisconnect):
                    logger.info("Could not send an error to the disconnected client.")

    try:
        while True:
            try:
                message = json.loads(await websocket.receive_text())
            except json.JSONDecodeError:
                await send_event({"type": "error", "detail": "Invalid JSON message."})
                continue
            if not isinstance(message, dict):
                await send_event({"type": "error", "detail": "Message must be a JSON object."})
                continue

            message_type = message.get("type")
            if message_type == "ping":
                await send_event({"type": "pong"})
            elif message_type == "config":
                requested_session = message.get("session_id")
                requested_language = message.get("language")
                if requested_session is not None:
                    if (
                        not isinstance(requested_session, str)
                        or not requested_session.strip()
                        or len(requested_session) > 128
                    ):
                        await send_event(
                            {"type": "error", "detail": "Invalid session_id."}
                        )
                        continue
                if requested_language is not None:
                    if (
                        not isinstance(requested_language, str)
                        or requested_language not in {"tw", "en-GH"}
                    ):
                        await send_event(
                            {"type": "error", "detail": "Language must be 'tw' or 'en-GH'."}
                        )
                        continue
                if requested_session is not None or requested_language is not None:
                    session.interrupt()
                if requested_session is not None:
                    session.session_id = requested_session.strip()
                if requested_language is not None:
                    session.language = requested_language
                await send_event(
                    {"type": "configured", "language": session.language}
                )
            elif message_type == "interrupt":
                session.interrupt()
                await send_event({"type": "interrupted"})
            elif message_type == "audio_turn":
                audio_b64 = message.get("audio_base64")
                audio_format = message.get("format", "wav")
                if not isinstance(audio_b64, str) or not audio_b64:
                    await send_event(
                        {"type": "error", "detail": "audio_base64 is required."}
                    )
                    continue
                if len(audio_b64) > MAX_BASE64_CHARS:
                    await send_event(
                        {"type": "error", "detail": "Audio payload exceeds the size limit."}
                    )
                    continue
                if not isinstance(audio_format, str):
                    await send_event(
                        {"type": "error", "detail": "Invalid audio format."}
                    )
                    continue
                audio_format = audio_format.lower().lstrip(".")
                if audio_format not in ALLOWED_AUDIO_FORMATS:
                    await send_event(
                        {
                            "type": "error",
                            "detail": "Audio format must be wav, m4a, mp3, mp4, aac, webm, or ogg.",
                        }
                    )
                    continue

                session.interrupt()
                generation = session.generation
                session.active_task = asyncio.create_task(
                    handle_turn(audio_b64, audio_format, generation)
                )
            else:
                await send_event({"type": "error", "detail": "Unknown message type."})
    except WebSocketDisconnect:
        session.interrupt()
