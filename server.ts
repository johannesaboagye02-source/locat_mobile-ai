import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { WebSocket, WebSocketServer } from "ws";

import {
  type AIActionResponse,
  KofiConversationEngine,
} from "./src/ai/conversationEngine.js";
import { KasaASREngine } from "./src/speech/asrEngine.js";
import { KasaTTSEngine } from "./src/speech/ttsEngine.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number.parseInt(process.env.PORT || "3000", 10);
const HOST = "0.0.0.0";
const MAX_AUDIO_BYTES = 8 * 1024 * 1024;
const MAX_BASE64_CHARS = 4 * Math.floor((MAX_AUDIO_BYTES + 2) / 3);
const ALLOWED_AUDIO_FORMATS = new Set([
  "wav",
  "m4a",
  "mp3",
  "mp4",
  "aac",
  "webm",
  "ogg",
]);
const WARMUP_ON_START = ["1", "true", "yes"].includes(
  (process.env.WARMUP_ON_START ?? "true").toLowerCase(),
);
const ASR_DEBUG_AUDIO = ["1", "true", "yes"].includes(
  (process.env.ASR_DEBUG_AUDIO ?? "false").toLowerCase(),
);
const ASR_DEBUG_AUDIO_DIR = process.env.ASR_DEBUG_AUDIO_DIR || "/tmp";
const CONFIGURED_ORIGINS = (
  process.env.CORS_ORIGINS || "http://localhost:3000,http://127.0.0.1:3000"
)
  .split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);

const asr = new KasaASREngine();
const tts = new KasaTTSEngine();
const ai = new KofiConversationEngine();
let modelsWarmedUp = false;

function resolveUiPath(): string {
  const candidates = [
    path.resolve(__dirname, "test_ui.html"),
    path.resolve(__dirname, "..", "test_ui.html"),
    path.resolve(process.cwd(), "test_ui.html"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[0];
}

function saveDebugAudio(filePath: string, rawAudio: Buffer): void {
  const fd = fs.openSync(
    filePath,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC,
    0o600,
  );
  try {
    fs.fchmodSync(fd, 0o600);
    fs.writeSync(fd, rawAudio);
  } finally {
    fs.closeSync(fd);
  }
}

function splitSentences(text: string): string[] {
  const cleaned = text.trim();
  if (!cleaned) return [];
  const parts = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts : [cleaned];
}

function actionPayload(action: AIActionResponse): Record<string, unknown> {
  return {
    reply: action.spokenReply,
    language: action.language,
    intent: action.intent,
    nav_target: action.navTarget,
    slots: action.slots,
    expects_followup: action.expectsFollowup,
  };
}

function decodeStrictBase64(input: string): Buffer {
  const normalized = input.replace(/\s+/g, "");
  if (
    !normalized ||
    normalized.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(normalized)
  ) {
    throw new Error("Invalid base64 audio payload.");
  }
  return Buffer.from(normalized, "base64");
}

const app = express();
app.disable("x-powered-by");

app.use(
  cors({
    origin: CONFIGURED_ORIGINS.includes("*") ? true : CONFIGURED_ORIGINS,
    credentials: false,
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type", "Authorization"],
  }),
);
app.use(express.json({ limit: "2mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AUDIO_BYTES },
});

app.get("/", (_req: Request, res: Response) => {
  const htmlPath = resolveUiPath();
  if (!fs.existsSync(htmlPath)) {
    res.status(404).send("test_ui.html not found.");
    return;
  }
  res.type("html").sendFile(htmlPath);
});

app.get("/health", (_req: Request, res: Response) => {
  res.json({
    status: "ok",
    models_warmed_up: modelsWarmedUp,
    modules: ["speech.asr", "speech.tts", "ai.conversation"],
  });
});

app.post("/api/v1/chat", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const rawMessage = body?.message;
  const rawSessionId = body?.session_id ?? "default";
  const rawLanguage = body?.language ?? "tw";

  if (typeof rawMessage !== "string") {
    res.status(422).json({ detail: "Message must be a string." });
    return;
  }
  const message = rawMessage.trim();
  if (!message || message.length > 4000) {
    res.status(422).json({ detail: "Message must be between 1 and 4000 characters." });
    return;
  }
  if (typeof rawSessionId !== "string") {
    res.status(422).json({ detail: "Session ID must be a string." });
    return;
  }
  const sessionId = rawSessionId.trim();
  if (!sessionId || sessionId.length > 128) {
    res.status(422).json({ detail: "Session ID must be between 1 and 128 characters." });
    return;
  }
  if (typeof rawLanguage !== "string") {
    res.status(422).json({ detail: "Language must be 'tw' or 'en-GH'." });
    return;
  }
  const language = rawLanguage.trim();
  if (language !== "tw" && language !== "en-GH") {
    res.status(422).json({ detail: "Language must be 'tw' or 'en-GH'." });
    return;
  }

  const action = ai.respond(message, sessionId, language);
  res.json(actionPayload(action));
});

app.post("/api/v1/tts", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const rawText = body?.text;
  if (typeof rawText !== "string") {
    res.status(422).json({ detail: "Text must be a string." });
    return;
  }
  const text = rawText.trim();
  if (!text || text.length > 2000) {
    res.status(422).json({ detail: "Text must be between 1 and 2000 characters." });
    return;
  }

  const wavBytes = tts.synthesize(text);
  if (wavBytes.length === 0) {
    res.status(500).json({ detail: "TTS returned no audio." });
    return;
  }

  res.json({
    audio_base64: wavBytes.toString("base64"),
    mime_type: "audio/wav",
  });
});

app.post(
  "/api/v1/voice",
  (req: Request, res: Response, next: NextFunction) => {
    upload.single("audio")(req, res, (error: unknown) => {
      if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
        res.status(413).json({ detail: "Audio upload exceeds the size limit." });
        return;
      }
      if (error) {
        next(error);
        return;
      }
      next();
    });
  },
  (req: Request, res: Response) => {
    const file = req.file;
    if (!file || !file.buffer || file.buffer.length === 0) {
      res.status(422).json({ detail: "Empty audio upload." });
      return;
    }
    if (file.buffer.length > MAX_AUDIO_BYTES) {
      res.status(413).json({ detail: "Audio upload exceeds the size limit." });
      return;
    }

    const sessionId = String(req.body?.session_id ?? "default").trim();
    const language = String(req.body?.language ?? "tw").trim();
    if (!sessionId || sessionId.length > 128) {
      res.status(422).json({ detail: "Invalid session ID." });
      return;
    }
    if (language !== "tw" && language !== "en-GH") {
      res.status(422).json({ detail: "Language must be 'tw' or 'en-GH'." });
      return;
    }

    const extension = path
      .extname(file.originalname || "turn.wav")
      .toLowerCase()
      .replace(/^\./, "");
    const audioFormat = ALLOWED_AUDIO_FORMATS.has(extension) ? extension : "wav";
    const transcript = asr.transcribe(file.buffer, `turn.${audioFormat}`, language);
    const action = ai.respond(transcript, sessionId, language);
    const wavBytes = tts.synthesize(action.spokenReply);
    if (wavBytes.length === 0) {
      res.status(500).json({ detail: "TTS returned no audio." });
      return;
    }

    res.json({
      transcript,
      ...actionPayload(action),
      audio_base64: wavBytes.toString("base64"),
      mime_type: "audio/wav",
    });
  },
);

app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
  console.error("[server] Unhandled error:", err);
  res.status(500).json({ detail: "Internal server error." });
});

class LiveCallSession {
  sessionId: string;
  language: string;
  generation = 0;

  constructor(sessionId?: string, language = "tw") {
    this.sessionId = sessionId || `live_${crypto.randomBytes(16).toString("hex")}`;
    this.language = language;
  }

  interrupt(): void {
    this.generation += 1;
  }
}

function isOriginAllowed(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  if (CONFIGURED_ORIGINS.includes("*") || CONFIGURED_ORIGINS.includes(origin)) {
    return true;
  }
  try {
    const parsedOrigin = new URL(origin);
    const host = req.headers.host;
    return Boolean(host && parsedOrigin.host === host);
  } catch {
    return false;
  }
}

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on("upgrade", (req, socket, head) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  if (reqUrl.pathname !== "/ws/live-voice") {
    socket.destroy();
    return;
  }
  if (!isOriginAllowed(req)) {
    socket.write("HTTP/1.1 403 Forbidden\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws: WebSocket) => {
  const session = new LiveCallSession();

  const sendEvent = (event: Record<string, unknown>): void => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  };

  sendEvent({ type: "ready", session_id: session.sessionId });

  const handleTurn = async (
    audioB64: string,
    audioFormat: string,
    generation: number,
  ): Promise<void> => {
    try {
      const rawAudio = decodeStrictBase64(audioB64);
      if (rawAudio.length === 0) {
        throw new Error("Audio payload is empty.");
      }
      if (rawAudio.length > MAX_AUDIO_BYTES) {
        throw new Error("Audio payload exceeds the size limit.");
      }

      if (ASR_DEBUG_AUDIO) {
        const debugPath = path.join(
          ASR_DEBUG_AUDIO_DIR,
          `last_browser_turn.${audioFormat}`,
        );
        try {
          saveDebugAudio(debugPath, rawAudio);
        } catch (error) {
          console.error(`Could not save debug audio to ${debugPath}:`, error);
        }
        const waveform = asr.to16kMono(rawAudio, `turn.${audioFormat}`);
        let peak = 0;
        let energy = 0;
        for (let i = 0; i < waveform.length; i += 1) {
          const sample = waveform[i];
          const abs = Math.abs(sample);
          if (abs > peak) peak = abs;
          energy += sample * sample;
        }
        const rms = waveform.length > 0 ? Math.sqrt(energy / waveform.length) : 0;
        console.info(
          `BROWSER TURN: ${rawAudio.length} bytes | ${(waveform.length / 16000).toFixed(2)} sec | peak=${peak.toFixed(4)} | rms=${rms.toFixed(4)}`,
        );
      }

      const alertDelayMs = Number.parseInt(
        process.env.SEARCHING_ALERT_DELAY_MS || "350",
        10,
      );
      let alertSent = false;
      const alertTimer = setTimeout(() => {
        if (generation !== session.generation || alertSent) return;
        alertSent = true;
        const alertText = ai.getSearchingAlert(session.language);
        sendEvent({
          type: "status",
          stage: "searching",
          message: alertText,
        });
        const alertWav = tts.synthesize(alertText);
        if (alertWav.length > 0 && generation === session.generation) {
          sendEvent({
            type: "audio_chunk",
            index: -1,
            is_last: false,
            is_alert: true,
            audio_base64: alertWav.toString("base64"),
            mime_type: "audio/wav",
          });
        }
      }, alertDelayMs);

      let transcript = "";
      let action: AIActionResponse;
      try {
        const started = performance.now();
        transcript = asr.transcribe(
          rawAudio,
          `turn.${audioFormat}`,
          session.language,
        );
        if (ASR_DEBUG_AUDIO) {
          const elapsed = ((performance.now() - started) / 1000).toFixed(2);
          console.info(`ASR OUTPUT: ${elapsed}s | ${JSON.stringify(transcript)}`);
        }
        if (generation !== session.generation) return;

        action = ai.respond(transcript, session.sessionId, session.language);
      } finally {
        clearTimeout(alertTimer);
      }
      if (generation !== session.generation) return;
      session.language = action.language;

      sendEvent({
        type: "transcript",
        text: transcript,
        language: action.language,
      });
      sendEvent({ type: "ai_action", ...actionPayload(action) });

      const sentences = splitSentences(action.spokenReply);
      for (let index = 0; index < sentences.length; index += 1) {
        if (generation !== session.generation) return;
        const wavBytes = tts.synthesize(sentences[index]);
        if (generation !== session.generation) return;
        if (wavBytes.length === 0) {
          throw new Error("TTS returned no audio for a reply sentence.");
        }
        sendEvent({
          type: "audio_chunk",
          index,
          is_last: index === sentences.length - 1,
          audio_base64: wavBytes.toString("base64"),
          mime_type: "audio/wav",
        });
        await Promise.resolve();
      }

      if (generation === session.generation) {
        sendEvent({ type: "turn_complete" });
      }
    } catch (error) {
      if (generation === session.generation) {
        sendEvent({
          type: "error",
          detail:
            error instanceof Error
              ? error.message
              : "Unable to process audio turn.",
        });
      }
    }
  };

  ws.on("message", (data) => {
    let message: unknown;
    try {
      message = JSON.parse(data.toString("utf-8"));
    } catch {
      sendEvent({ type: "error", detail: "Invalid JSON message." });
      return;
    }

    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      sendEvent({ type: "error", detail: "Message must be a JSON object." });
      return;
    }

    const msg = message as Record<string, unknown>;
    const messageType = msg.type;

    if (messageType === "ping") {
      sendEvent({ type: "pong" });
      return;
    }

    if (messageType === "config") {
      const requestedSession = msg.session_id;
      const requestedLanguage = msg.language;

      if (requestedSession !== undefined && requestedSession !== null) {
        if (
          typeof requestedSession !== "string" ||
          !requestedSession.trim() ||
          requestedSession.length > 128
        ) {
          sendEvent({ type: "error", detail: "Invalid session_id." });
          return;
        }
      }
      if (requestedLanguage !== undefined && requestedLanguage !== null) {
        if (
          typeof requestedLanguage !== "string" ||
          (requestedLanguage !== "tw" && requestedLanguage !== "en-GH")
        ) {
          sendEvent({
            type: "error",
            detail: "Language must be 'tw' or 'en-GH'.",
          });
          return;
        }
      }

      if (requestedSession != null || requestedLanguage != null) {
        session.interrupt();
      }
      if (typeof requestedSession === "string") {
        session.sessionId = requestedSession.trim();
      }
      if (typeof requestedLanguage === "string") {
        session.language = requestedLanguage;
      }
      sendEvent({ type: "configured", language: session.language });
      return;
    }

    if (messageType === "interrupt") {
      session.interrupt();
      sendEvent({ type: "interrupted" });
      return;
    }

    if (messageType === "audio_turn") {
      const audioB64 = msg.audio_base64;
      const rawFormat = msg.format ?? "wav";

      if (typeof audioB64 !== "string" || !audioB64) {
        sendEvent({ type: "error", detail: "audio_base64 is required." });
        return;
      }
      if (audioB64.length > MAX_BASE64_CHARS) {
        sendEvent({
          type: "error",
          detail: "Audio payload exceeds the size limit.",
        });
        return;
      }
      if (typeof rawFormat !== "string") {
        sendEvent({ type: "error", detail: "Invalid audio format." });
        return;
      }
      const audioFormat = rawFormat.toLowerCase().replace(/^\./, "");
      if (!ALLOWED_AUDIO_FORMATS.has(audioFormat)) {
        sendEvent({
          type: "error",
          detail:
            "Audio format must be wav, m4a, mp3, mp4, aac, webm, or ogg.",
        });
        return;
      }

      session.interrupt();
      const generation = session.generation;
      void handleTurn(audioB64, audioFormat, generation);
      return;
    }

    sendEvent({ type: "error", detail: "Unknown message type." });
  });

  ws.on("close", () => {
    session.interrupt();
  });
});

if (WARMUP_ON_START) {
  console.info("Warming up Kasa ASR and TTS engine stubs...");
  asr.warmup();
  tts.warmup();
  modelsWarmedUp = true;
  console.info("Speech engine stubs ready.");
}

server.listen(PORT, HOST, () => {
  console.info(`Live Voice Navigation Server listening on http://${HOST}:${PORT}`);
});
