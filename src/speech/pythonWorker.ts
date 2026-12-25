import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createInterface } from "node:readline";

interface WorkerMessage {
  event?: string;
  id?: number;
  ok?: boolean;
  result?: unknown;
  error?: string;
  asr_loaded?: boolean;
  tts_loaded?: boolean;
}

interface PendingRequest {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout;
}

interface ReadyWaiter {
  resolve(): void;
  reject(error: Error): void;
  timeout: NodeJS.Timeout;
}

type BackendStatus = "unavailable" | "available" | "ready";

export class SpeechWorkerError extends Error {}

class PythonSpeechWorker {
  private child: ChildProcessWithoutNullStreams | null = null;
  private ready = false;
  private nextRequestId = 1;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly readyWaiters: ReadyWaiter[] = [];
  private asrLoaded = false;
  private ttsLoaded = false;

  get connected(): boolean {
    return this.ready;
  }

  get asrStatus(): BackendStatus {
    if (!this.ready) return "unavailable";
    return this.asrLoaded ? "ready" : "available";
  }

  get ttsStatus(): BackendStatus {
    if (!this.ready) return "unavailable";
    return this.ttsLoaded ? "ready" : "available";
  }

  get modelsWarmedUp(): boolean {
    return this.ready && this.asrLoaded && this.ttsLoaded;
  }

  start(asrRepoId: string, ttsRepoId: string): void {
    if (this.child) return;
    const projectRoot = process.cwd();
    if (!existsSync(path.join(projectRoot, "speech", "worker.py"))) {
      console.error(`[speech-worker] Python worker not found under ${projectRoot}/speech.`);
      return;
    }

    const python = process.env.PYTHON_EXECUTABLE || "python3";
    const child = spawn(python, ["-u", "-m", "speech.worker"], {
      cwd: projectRoot,
      env: {
        ...process.env,
        KASA_ASR_REPO: asrRepoId,
        KASA_TTS_REPO: ttsRepoId,
      },
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;

    const output = createInterface({ input: child.stdout });
    output.on("line", (line) => this.handleLine(line));
    child.stderr.on("data", (chunk: Buffer) => {
      process.stderr.write(`[speech-worker] ${chunk.toString()}`);
    });
    child.on("error", (error) => {
      console.error("[speech-worker] Could not start Python:", error.message);
      this.failWorker(error);
    });
    child.on("close", (code, signal) => {
      const error = new SpeechWorkerError(
        `Python speech worker exited (code=${code}, signal=${signal}).`,
      );
      this.failWorker(error);
    });
  }

  async request<T>(
    operation: string,
    payload: Record<string, unknown> = {},
    timeoutMs = 120_000,
  ): Promise<T> {
    await this.waitUntilReady();
    const child = this.child;
    if (!child || !this.ready) {
      throw new Error("Python speech worker is not available.");
    }

    const id = this.nextRequestId++;
    return new Promise<T>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.rejectRequest(
          id,
          new SpeechWorkerError(`Speech worker timed out during ${operation}.`),
        );
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timeout,
      });

      const request = `${JSON.stringify({ id, operation, ...payload })}\n`;
      try {
        child.stdin.write(request, (error?: Error | null) => {
          if (error) this.rejectRequest(id, new SpeechWorkerError(error.message));
        });
      } catch (error) {
        this.rejectRequest(
          id,
          new SpeechWorkerError(
            error instanceof Error ? error.message : "Could not write to speech worker.",
          ),
        );
      }
    });
  }

  warmup(): Promise<unknown> {
    return this.request("warmup", {}, 900_000);
  }

  stop(): void {
    const child = this.child;
    this.child = null;
    this.ready = false;
    if (child && !child.killed) child.kill("SIGTERM");
    this.failPending(new SpeechWorkerError("Python speech worker stopped."));
  }

  private async waitUntilReady(): Promise<void> {
    if (this.ready) return;
    if (!this.child) {
      throw new SpeechWorkerError(
        "Python speech worker did not start. Install requirements-speech.txt and check PYTHON_EXECUTABLE.",
      );
    }
    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => {
        const index = this.readyWaiters.findIndex((waiter) => waiter.timeout === timeout);
        if (index >= 0) this.readyWaiters.splice(index, 1);
        reject(new SpeechWorkerError("Python speech worker did not become ready in time."));
      }, 30_000);
      this.readyWaiters.push({ resolve, reject, timeout });
    });
  }

  private handleLine(line: string): void {
    let message: WorkerMessage;
    try {
      message = JSON.parse(line) as WorkerMessage;
    } catch (error) {
      console.error("[speech-worker] Invalid worker response:", line, error);
      return;
    }

    this.asrLoaded = message.asr_loaded ?? this.asrLoaded;
    this.ttsLoaded = message.tts_loaded ?? this.ttsLoaded;
    if (message.event === "ready") {
      this.ready = true;
      for (const waiter of this.readyWaiters.splice(0)) {
        clearTimeout(waiter.timeout);
        waiter.resolve();
      }
      console.info("[speech-worker] Python speech worker is ready.");
      return;
    }
    if (typeof message.id !== "number") return;

    const pending = this.pending.get(message.id);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pending.delete(message.id);
    if (message.ok) {
      pending.resolve(message.result);
    } else {
      pending.reject(
        new SpeechWorkerError(message.error || "Speech worker request failed."),
      );
    }
  }

  private rejectRequest(id: number, error: Error): void {
    const pending = this.pending.get(id);
    if (!pending) return;
    clearTimeout(pending.timeout);
    this.pending.delete(id);
    pending.reject(error);
  }

  private failWorker(error: Error): void {
    const workerError =
      error instanceof SpeechWorkerError
        ? error
        : new SpeechWorkerError(error.message);
    this.ready = false;
    this.asrLoaded = false;
    this.ttsLoaded = false;
    this.failPending(workerError);
    for (const waiter of this.readyWaiters.splice(0)) {
      clearTimeout(waiter.timeout);
      waiter.reject(workerError);
    }
    this.child = null;
  }

  private failPending(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timeout);
      pending.reject(error);
      this.pending.delete(id);
    }
  }
}

export const pythonSpeechWorker = new PythonSpeechWorker();
