# locat_mobile-ai

Kofi is a Node.js/TypeScript voice-navigation demo with a local conversation
engine, an Express API, a Python speech worker, and a browser test UI.

## Run locally

Install the JavaScript and Python dependencies:

```sh
npm install
python3 -m pip install -r requirements-speech.txt
cp .env.example .env
npm run build
npm run dev
```

The server listens on port `3000` by default. Set `PORT` to use another port.
Open `http://localhost:3000/` for the tester. Microphone access requires
localhost or HTTPS. For manually controlled recording, open
`http://localhost:3000/?pushToTalk=1`.

The Node server starts the Python speech worker automatically. On first startup,
the worker downloads the configured ASR and TTS models from Hugging Face and
caches them outside the repository. The ASR model defaults to
`JOHANNES02/kasaASR-mobile-tiny`; the TTS model defaults to
`Johannes2020/kasaTTS-mobile`. Set `KASA_ASR_REPO` or `KASA_TTS_REPO` to choose
different model IDs. If Python is not on `PATH` as `python3`, set
`PYTHON_EXECUTABLE` to its absolute path.

Set `WARMUP_ON_START=false` to defer downloading/loading models until a speech
request. `GET /health` reports whether the worker is available and whether each
model is loaded.

Use `npm start` after `npm run build` to run the compiled server. `npm run lint`
performs a TypeScript check. Run the Python tests with
`python3 -m unittest discover -s tests`.

## API

- `GET /health` — application and speech model status.
- `POST /api/v1/chat` — text conversation and navigation actions.
- `POST /api/v1/tts` — speech synthesis, returning WAV audio.
- `POST /api/v1/voice` — audio transcription, conversation, and WAV response.
- `GET /ws/live-voice` — WebSocket events for live voice turns.

Configure browser origins with `CORS_ORIGINS` as a comma-separated list. This
server does not include authentication; expose it only on a trusted network.
