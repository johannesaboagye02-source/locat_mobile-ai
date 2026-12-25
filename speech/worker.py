from __future__ import annotations

import base64
import binascii
import json
import logging
import sys
import traceback
from typing import Any

from speech import KasaASREngine, KasaTTSEngine

logging.basicConfig(stream=sys.stderr, level=logging.INFO)

asr = KasaASREngine()
tts = KasaTTSEngine()


def _state() -> dict[str, bool]:
    return {"asr_loaded": asr.is_loaded, "tts_loaded": tts.is_loaded}


def _handle(request: dict[str, Any]) -> Any:
    operation = request.get("operation")
    if operation == "health":
        return _state()
    if operation == "warmup":
        asr.warmup()
        tts.warmup()
        return _state()
    if operation == "warmup_asr":
        asr.warmup()
        return _state()
    if operation == "warmup_tts":
        tts.warmup()
        return _state()
    if operation in {"transcribe", "audio_metrics"}:
        encoded_audio = request.get("audio_base64")
        if not isinstance(encoded_audio, str):
            raise ValueError("audio_base64 must be a string.")
        try:
            audio_bytes = base64.b64decode(encoded_audio, validate=True)
        except (binascii.Error, ValueError) as error:
            raise ValueError("Invalid base64 audio payload.") from error
        if operation == "audio_metrics":
            result = asr.audio_metrics(
                audio_bytes, str(request.get("filename") or "audio.wav")
            )
        else:
            result = asr.transcribe(
                audio_bytes,
                str(request.get("filename") or "audio.wav"),
                request.get("language"),
            )
        return result
    if operation == "synthesize":
        text = request.get("text")
        if not isinstance(text, str):
            raise ValueError("text must be a string.")
        return base64.b64encode(tts.synthesize(text)).decode("ascii")
    raise ValueError(f"Unknown speech worker operation: {operation!r}")


def main() -> None:
    print(json.dumps({"event": "ready", **_state()}), flush=True)
    for line in sys.stdin:
        request_id: Any = None
        try:
            request = json.loads(line)
            if not isinstance(request, dict):
                raise ValueError("Worker requests must be JSON objects.")
            request_id = request.get("id")
            result = _handle(request)
            response = {"id": request_id, "ok": True, "result": result, **_state()}
        except Exception as error:
            traceback.print_exc(file=sys.stderr)
            response = {
                "id": request_id,
                "ok": False,
                "error": str(error),
                **_state(),
            }
        print(json.dumps(response, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
