# locat_mobile-ai

## Voice assistant modules

The project keeps speech recognition, speech synthesis, and conversation/navigation
in separate packages:

- `speech.KasaASREngine` transcribes audio bytes.
- `speech.KasaTTSEngine` synthesizes 16 kHz WAV audio.
- `ai.KofiConversationEngine` returns spoken replies and structured navigation
  actions. Navigation and guided selling work without an LLM.

Install the Python dependencies with `pip install -r requirements.txt`. The
conversation engine has no built-in language model. To connect a model you
build locally, pass an in-process `llm_fn` adapter to
`KofiConversationEngine`; without one, navigation and guided flows remain
offline and open-ended questions use a simple fallback.

Run `python -m unittest tests.test_conversation_engine` for the AI module tests.
Run `python app.py` to warm up the speech models and exercise the AI → TTS → ASR
flow; the first run downloads the configured Faster-Whisper model
(`JOHANNES02/kasaASR-mobile-tiny` by default) and TTS model checkpoint. Set
`KASA_ASR_REPO` to another Hugging Face model ID or a local CTranslate2 model
directory. English-Ghana requests are decoded as English; Twi uses automatic
language detection because Whisper has no explicit Akan/Twi language code, so
Twi recognition remains best-effort. ASR does not use a domain-word prompt
because it can cause the model to echo suggested words that were not spoken.
Twi is the default
language for the browser, API requests, ASR hints and Kofi's replies; Ghanaian
English remains selectable.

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

The guided selling flow asks for explicit confirmation before requesting the
`publish_produce_listing` tool. Its default GHarvest marketplace adapter is
unavailable, so Kofi reports that nothing was published. Inject a real
`MarketplaceAdapter` only after connecting and verifying the platform API.

For manual microphone testing, open the tester with `?pushToTalk=1`; tap to start
recording and tap again to send, with a 20-second limit. Set `ASR_DEBUG_AUDIO=true`
to log decoded duration, peak, RMS, and transcript, and save the latest WebSocket
audio turn under `/tmp/last_browser_turn.<format>`. Debug audio saving is disabled
by default because recordings can contain sensitive speech.