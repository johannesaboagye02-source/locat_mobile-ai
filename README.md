# locat_mobile-ai

## Voice assistant modules

The project keeps speech recognition, speech synthesis, and conversation/navigation
in separate packages:

- `speech.KasaASREngine` transcribes audio bytes.
- `speech.KasaTTSEngine` synthesizes 16 kHz WAV audio.
- `ai.KofiConversationEngine` returns spoken replies and structured navigation
  actions. Navigation and guided selling work without an LLM.

Install the Python dependencies with `pip install -r requirements.txt`. Set
`OLLAMA_URL` (for example, `http://localhost:11434`) to enable Ollama answers for
open-ended questions. `OLLAMA_MODEL` optionally selects the model and defaults to
`qwen2.5:3b`. A custom LLM can instead be supplied with the `llm_fn` constructor
argument.

Run `python -m unittest tests.test_conversation_engine` for the AI module tests.
Run `python app.py` to warm up the speech models and exercise the AI → TTS → ASR
flow; the first run downloads the configured ASR and TTS model checkpoints.

Run the HTTP and WebSocket server locally with
`uvicorn server:app --host 127.0.0.1 --port 8000`.
Set `WARMUP_ON_START=false` to defer model loading until the first request. Configure
browser origins with `CORS_ORIGINS` as a comma-separated list; this server does not
include authentication, so bind to `0.0.0.0` only on a trusted network.

The REST routes are `POST /api/v1/chat`, `POST /api/v1/voice`, and `GET /health`.
For `/ws/live-voice`, send JSON messages with `type: "config"`, `"audio_turn"`,
`"interrupt"`, or `"ping"`; the server responds with transcript/action events,
sentence-sized WAV `audio_chunk` events, and `turn_complete`. Open
`http://127.0.0.1:8000/` for the microphone-based browser tester; microphone access
requires HTTPS or localhost. It switches demo screens on `ai_action` and includes a
text-to-chat/TTS fallback.