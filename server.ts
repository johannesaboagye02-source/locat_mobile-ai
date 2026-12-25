import "dotenv/config";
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
import {
  pythonSpeechWorker,
  SpeechWorkerError,
} from "./src/speech/pythonWorker.js";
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
    models_warmed_up: pythonSpeechWorker.modelsWarmedUp,
    speech_worker: pythonSpeechWorker.connected ? "available" : "unavailable",
    asr_status: asr.status,
    tts_status: tts.status,
    modules: ["speech.asr", "speech.tts", "ai.conversation"],
  });
});

app.post("/api/v1/chat", async (req: Request, res: Response, next: NextFunction) => {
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

  try {
    if (body?.screen_context && typeof body.screen_context === "object" && !Array.isArray(body.screen_context)) {
      const sc = body.screen_context as Record<string, unknown>;
      ai.readScreen(
        sessionId,
        {
          screenName: typeof sc.screen_name === "string" ? sc.screen_name : undefined,
          title: typeof sc.title === "string" ? sc.title : undefined,
          rawText: typeof sc.raw_text === "string" ? sc.raw_text : undefined,
          elements: Array.isArray(sc.elements) ? (sc.elements as never[]) : undefined,
        },
        language,
      );
    }

    const action = await ai.respondAsync(message, sessionId, language);
    res.json(actionPayload(action));
  } catch (error) {
    next(error);
  }
});

function parseSessionIdParam(raw: unknown): string | null {
  const sid = typeof raw === "string" ? raw.trim() : "default";
  if (!sid || sid.length > 128) return null;
  return sid;
}

function parseLanguageParam(raw: unknown): "tw" | "en-GH" | null {
  const lang = typeof raw === "string" ? raw.trim() : "en-GH";
  if (lang === "tw" || lang === "en-GH") return lang;
  return null;
}

app.get("/api/v1/notifications", (req: Request, res: Response) => {
  const sessionId = parseSessionIdParam(req.query.session_id);
  if (!sessionId) {
    res.status(422).json({ detail: "Invalid session_id." });
    return;
  }
  const onlyUnread = req.query.unread === "1" || req.query.unread === "true";
  const notifications = ai.getNotifications(sessionId, onlyUnread);
  res.json({
    session_id: sessionId,
    unread_count: ai.getNotifications(sessionId, true).length,
    action_required_count: notifications.filter(
      (n) => !n.read && (n.requiresAction || n.priority === "urgent"),
    ).length,
    notifications,
  });
});

app.post("/api/v1/notifications", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const sessionId = parseSessionIdParam(body?.session_id);
  if (!sessionId) {
    res.status(422).json({ detail: "Invalid session_id." });
    return;
  }
  const title = typeof body?.title === "string" ? body.title.trim() : "";
  const message = typeof body?.body === "string" ? body.body.trim() : "";
  if (!title || title.length > 120 || !message || message.length > 400) {
    res.status(422).json({ detail: "title (1-120 chars) and body (1-400 chars) are required." });
    return;
  }
  const allowedCategories = new Set([
    "action_required",
    "reminder",
    "news",
    "screen",
    "market",
    "system",
  ]);
  const allowedPriorities = new Set(["urgent", "high", "normal"]);
  const category =
    typeof body?.category === "string" && allowedCategories.has(body.category)
      ? (body.category as "action_required" | "reminder" | "news" | "screen" | "market" | "system")
      : undefined;
  const priority =
    typeof body?.priority === "string" && allowedPriorities.has(body.priority)
      ? (body.priority as "urgent" | "high" | "normal")
      : undefined;

  const created = ai.pushNotification(sessionId, {
    title,
    body: message,
    category,
    priority,
    requiresAction: Boolean(body?.requires_action),
    suggestedAction: typeof body?.suggested_action === "string" ? body.suggested_action : undefined,
  });
  res.status(201).json({ notification: created });
});

app.post("/api/v1/notifications/:id/ack", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const sessionId = parseSessionIdParam(body?.session_id ?? req.query.session_id);
  if (!sessionId) {
    res.status(422).json({ detail: "Invalid session_id." });
    return;
  }
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(422).json({ detail: "Invalid notification id." });
    return;
  }
  const updated = ai.acknowledgeNotification(sessionId, id, Boolean(body?.dismiss));
  if (!updated) {
    res.status(404).json({ detail: "Notification not found." });
    return;
  }
  res.json({ notification: updated });
});

app.post("/api/v1/screen/read", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const sessionId = parseSessionIdParam(body?.session_id);
  const language = parseLanguageParam(body?.language);
  if (!sessionId || !language) {
    res.status(422).json({ detail: "Invalid session_id or language." });
    return;
  }
  const screenName = typeof body?.screen_name === "string" ? body.screen_name : undefined;
  const title = typeof body?.title === "string" ? body.title : undefined;
  const rawText = typeof body?.raw_text === "string" ? body.raw_text : undefined;
  const elements = Array.isArray(body?.elements) ? body.elements : undefined;
  if (!screenName && !title && !rawText && (!elements || elements.length === 0)) {
    res.status(422).json({ detail: "Provide screen_name, title, raw_text, or elements." });
    return;
  }
  const analysis = ai.readScreen(
    sessionId,
    { screenName, title, rawText, elements: elements as never[] | undefined },
    language,
  );
  res.json(analysis);
});

app.get("/api/v1/memory", (req: Request, res: Response) => {
  const sessionId = parseSessionIdParam(req.query.session_id);
  if (!sessionId) {
    res.status(422).json({ detail: "Invalid session_id." });
    return;
  }
  res.json({ session_id: sessionId, ...ai.getMemorySnapshot(sessionId) });
});

app.post("/api/v1/search", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const sessionId = parseSessionIdParam(body?.session_id);
  const language = parseLanguageParam(body?.language);
  const query = typeof body?.query === "string" ? body.query.trim() : "";
  if (!sessionId || !language || !query || query.length > 500) {
    res.status(422).json({ detail: "Provide query (1-500 chars), valid session_id, and language." });
    return;
  }
  res.json(ai.deepSearch(query, sessionId, language));
});

app.get("/api/v1/news", async (req: Request, res: Response, next: NextFunction) => {
  const sessionId = parseSessionIdParam(req.query.session_id);
  const language = parseLanguageParam(req.query.language);
  if (!sessionId || !language) {
    res.status(422).json({ detail: "Invalid session_id or language." });
    return;
  }
  const topic =
    typeof req.query.topic === "string" && req.query.topic.trim()
      ? req.query.topic.trim().slice(0, 100)
      : undefined;
  const refresh = req.query.refresh === "1" || req.query.refresh === "true";
  const rawLimit = Number.parseInt(String(req.query.limit ?? "5"), 10);
  const limit = Number.isInteger(rawLimit) ? Math.min(Math.max(1, rawLimit), 12) : 5;
  try {
    const result = await ai.checkNews({ topic, refresh, sessionId, language, limit });
    res.json(result);
  } catch (error) {
    next(error);
  }
});

app.post("/api/v1/summarize", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!text || text.length > 16000) {
    res.status(422).json({ detail: "text must be between 1 and 16000 characters." });
    return;
  }
  const mode =
    body?.mode === "bullets" || body?.mode === "kid" ? body.mode : "brief";
  const rawMax = Number.parseInt(String(body?.max_points ?? "3"), 10);
  const maxPoints = Number.isInteger(rawMax) ? Math.min(Math.max(1, rawMax), 8) : 3;
  res.json(ai.summarize(text, mode, maxPoints));
});

app.get("/api/v1/explain-kid/topics", (_req: Request, res: Response) => {
  res.json({ topics: ai.listKidTopics() });
});

app.post("/api/v1/explain-kid", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const sessionId = parseSessionIdParam(body?.session_id);
  const language = parseLanguageParam(body?.language);
  const topic = typeof body?.topic === "string" ? body.topic.trim() : "";
  if (!sessionId || !language || !topic || topic.length > 4000) {
    res.status(422).json({ detail: "Provide topic (1-4000 chars), valid session_id, and language." });
    return;
  }
  res.json(ai.explainForKid(topic, sessionId, language));
});

app.get("/api/v1/explain-kid/progress", (req: Request, res: Response) => {
  const sessionId = parseSessionIdParam(req.query.session_id);
  if (!sessionId) {
    res.status(422).json({ detail: "Invalid session_id." });
    return;
  }
  res.json({ session_id: sessionId, progress: ai.getKidProgress(sessionId) });
});

app.post("/api/v1/explain-kid/quiz-answer", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const sessionId = parseSessionIdParam(body?.session_id);
  const language = parseLanguageParam(body?.language);
  const topic = typeof body?.topic === "string" ? body.topic.trim() : "";
  const answer = typeof body?.answer === "string" ? body.answer.trim() : "";
  if (!sessionId || !language || !topic || topic.length > 200 || !answer || answer.length > 500) {
    res.status(422).json({ detail: "Provide topic, answer, valid session_id, and language." });
    return;
  }
  res.json(ai.answerKidQuiz(sessionId, topic, answer, language));
});

app.post("/api/v1/scam-check", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const language = parseLanguageParam(body?.language);
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  if (!language || !message || message.length > 4000) {
    res.status(422).json({ detail: "Provide message (1-4000 chars) and valid language." });
    return;
  }
  res.json(ai.checkScam(message, language));
});

app.get("/api/v1/prices", (req: Request, res: Response) => {
  const sessionId = parseSessionIdParam(req.query.session_id);
  if (!sessionId) {
    res.status(422).json({ detail: "Invalid session_id." });
    return;
  }
  const crop = typeof req.query.crop === "string" && req.query.crop.trim()
    ? req.query.crop.trim().slice(0, 40)
    : undefined;
  res.json({
    session_id: sessionId,
    quotes: ai.listPriceQuotes(sessionId, crop),
    trend: crop ? ai.getPriceTrend(sessionId, crop) : null,
  });
});

app.post("/api/v1/prices", (req: Request, res: Response) => {
  const body = req.body as Record<string, unknown> | undefined;
  const sessionId = parseSessionIdParam(body?.session_id);
  const crop = typeof body?.crop === "string" ? body.crop.trim() : "";
  const price = typeof body?.price === "number" ? body.price : Number.parseFloat(String(body?.price));
  if (!sessionId || !crop || crop.length > 40 || !Number.isFinite(price) || price <= 0) {
    res.status(422).json({ detail: "Provide crop, positive numeric price, and valid session_id." });
    return;
  }
  const quote = ai.logPriceQuote(sessionId, {
    crop,
    price,
    unit: typeof body?.unit === "string" ? body.unit : undefined,
    market: typeof body?.market === "string" ? body.market : undefined,
  });
  res.status(201).json({ quote, trend: ai.getPriceTrend(sessionId, quote.crop) });
});

app.get("/api/v1/weather", async (req: Request, res: Response, next: NextFunction) => {
  const sessionId = parseSessionIdParam(req.query.session_id);
  const language = parseLanguageParam(req.query.language);
  if (!sessionId || !language) {
    res.status(422).json({ detail: "Invalid session_id or language." });
    return;
  }
  const city = typeof req.query.city === "string" && req.query.city.trim()
    ? req.query.city.trim().slice(0, 40)
    : undefined;
  try {
    res.json(await ai.checkWeather(city, sessionId, language));
  } catch (error) {
    next(error);
  }
});

app.post("/api/v1/tts", async (req: Request, res: Response, next: NextFunction) => {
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

  try {
    const wavBytes = await tts.synthesize(text);
    if (wavBytes.length === 0) {
      res.status(500).json({ detail: "TTS returned no audio." });
      return;
    }

    res.json({
      audio_base64: wavBytes.toString("base64"),
      mime_type: "audio/wav",
    });
  } catch (error) {
    if (error instanceof SpeechWorkerError) {
      res.status(503).json({ detail: error.message });
      return;
    }
    next(error);
  }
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
  async (req: Request, res: Response, next: NextFunction) => {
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

    try {
      const transcript = await asr.transcribe(
        file.buffer,
        `turn.${audioFormat}`,
        language,
      );
      const action = ai.respond(transcript, sessionId, language);
      const wavBytes = await tts.synthesize(action.spokenReply);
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
    } catch (error) {
      if (error instanceof SpeechWorkerError) {
        res.status(503).json({ detail: error.message });
        return;
      }
      next(error);
    }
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
        try {
          const metrics = await asr.audioMetrics(rawAudio, `turn.${audioFormat}`);
          console.info(
            `BROWSER TURN: ${rawAudio.length} bytes | ${metrics.duration_seconds.toFixed(2)} sec | peak=${metrics.peak.toFixed(4)} | rms=${metrics.rms.toFixed(4)}`,
          );
        } catch (error) {
          console.warn(
            `Could not compute ASR audio metrics:`,
            error instanceof Error ? error.message : error,
          );
        }
      }

      const alertDelayMs = Number.parseInt(
        process.env.SEARCHING_ALERT_DELAY_MS || "350",
        10,
      );
      let alertSent = false;
      let turnFinished = false;
      const alertTimer = setTimeout(() => {
        if (generation !== session.generation || alertSent || turnFinished) return;
        alertSent = true;
        const alertText = ai.getSearchingAlert(session.language);
        sendEvent({
          type: "status",
          stage: "searching",
          message: alertText,
        });
        if (!tts.available) return;
        void (async () => {
          try {
            const alertWav = await tts.synthesize(alertText);
            if (
              alertWav.length > 0 &&
              generation === session.generation &&
              !turnFinished
            ) {
              sendEvent({
                type: "audio_chunk",
                index: -1,
                is_last: false,
                is_alert: true,
                audio_base64: alertWav.toString("base64"),
                mime_type: "audio/wav",
              });
            }
          } catch (error) {
            if (ASR_DEBUG_AUDIO) {
              console.warn(
                "Could not synthesize searching alert:",
                error instanceof Error ? error.message : error,
              );
            }
          }
        })();
      }, alertDelayMs);

      let transcript = "";
      let action: AIActionResponse;
      try {
        const started = performance.now();
        transcript = await asr.transcribe(
          rawAudio,
          `turn.${audioFormat}`,
          session.language,
        );
        if (ASR_DEBUG_AUDIO) {
          const elapsed = ((performance.now() - started) / 1000).toFixed(2);
          console.info(`ASR OUTPUT: ${elapsed}s | ${JSON.stringify(transcript)}`);
        }
        if (generation !== session.generation) return;

        action = await ai.respondAsync(
          transcript,
          session.sessionId,
          session.language,
        );
      } finally {
        turnFinished = true;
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
        const wavBytes = await tts.synthesize(sentences[index]);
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

    if (messageType === "screen_context") {
      const analysis = ai.readScreen(
        session.sessionId,
        {
          screenName: typeof msg.screen_name === "string" ? msg.screen_name : undefined,
          title: typeof msg.title === "string" ? msg.title : undefined,
          rawText: typeof msg.raw_text === "string" ? msg.raw_text : undefined,
          elements: Array.isArray(msg.elements) ? (msg.elements as never[]) : undefined,
        },
        session.language,
      );
      sendEvent({
        type: "screen_analyzed",
        screen: analysis,
      });
      if (analysis.requiresUserAction) {
        sendEvent({
          type: "notification_alert",
          title: `Action needed on ${analysis.title}`,
          message: analysis.spokenSummary,
          priority: "urgent",
          requires_action: true,
        });
      }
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

pythonSpeechWorker.start(asr.repoId, tts.repoId);

if (WARMUP_ON_START) {
  console.info("Warming up Kasa ASR and TTS models in Python worker...");
  void pythonSpeechWorker
    .warmup()
    .then(() => {
      console.info("Speech models warmed up and ready.");
    })
    .catch((error: unknown) => {
      console.warn(
        "Speech warmup unavailable (chat and navigation remain online):",
        error instanceof Error ? error.message : error,
      );
    });
}

// Proactive background watcher for breaking news & urgent alerts (opt-out with PROACTIVE_WATCH_INTERVAL_MS=0)
const PROACTIVE_WATCH_INTERVAL_MS = Number.parseInt(
  process.env.PROACTIVE_WATCH_INTERVAL_MS || "180000",
  10,
);
let watchTimer: NodeJS.Timeout | null = null;
if (Number.isFinite(PROACTIVE_WATCH_INTERVAL_MS) && PROACTIVE_WATCH_INTERVAL_MS > 0) {
  watchTimer = setInterval(() => {
    const openClients = Array.from(wss.clients).filter((c) => c.readyState === WebSocket.OPEN);
    if (openClients.length === 0) return;
    void ai
      .checkNews({ refresh: true, sessionId: "broadcast", language: "en-GH", limit: 3 })
      .then((news) => {
        if (news.freshlyDetected.length === 0) return;
        const top = news.freshlyDetected[0];
        const payload = JSON.stringify({
          type: "notification_alert",
          title: `Breaking: ${top.title}`,
          message: `${top.source} — ${top.summary || top.title}`.slice(0, 260),
          priority: "high",
          category: "news",
          requires_action: false,
        });
        for (const client of openClients) {
          if (client.readyState === WebSocket.OPEN) client.send(payload);
        }
      })
      .catch(() => {
        // Silent retry next cycle when offline
      });
  }, PROACTIVE_WATCH_INTERVAL_MS);
  watchTimer.unref?.();
}

const shutdown = (): void => {
  if (watchTimer) clearInterval(watchTimer);
  ai.flushState();
  pythonSpeechWorker.stop();
  server.close(() => process.exit(0));
};
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

server.listen(PORT, HOST, () => {
  console.info(`Live Voice Navigation Server listening on http://${HOST}:${PORT}`);
});
