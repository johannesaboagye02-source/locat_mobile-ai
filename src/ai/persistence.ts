/**
 * Safe, atomic local JSON persistence layer for Kofi's memory, notes, ledger,
 * notifications, price history, and kid learning progress.
 *
 * Security & reliability guarantees:
 *  - Strictly confined to AI_STATE_DIR (default: <cwd>/data) with path.sep check.
 *  - Writes atomically (temp file + rename) with 0o600 permissions.
 *  - Debounced writes keep chat turns sub-millisecond in hot path.
 *  - Gracefully recovers if the state file does not exist or is corrupted.
 *  - Opt out with DISABLE_DISK_PERSIST=1 (handy for ephemeral tests).
 */

import fs from "node:fs";
import path from "node:path";

export interface PersistedState {
  version: number;
  savedAt: string;
  memory?: Record<string, unknown>;
  farmTools?: Record<string, unknown>;
  notifications?: Record<string, unknown>;
  prices?: Record<string, unknown>;
  kidProgress?: Record<string, unknown>;
}

const STATE_FILENAME = "kofi_ai_state.json";

export class LocalStateStore {
  private readonly baseDir: string;
  private readonly statePath: string;
  private readonly enabled: boolean;
  private state: PersistedState;
  private saveTimer: NodeJS.Timeout | null = null;

  constructor(customDir?: string) {
    this.enabled = !["1", "true", "yes"].includes(
      (process.env.DISABLE_DISK_PERSIST ?? "false").toLowerCase(),
    );
    const root = path.resolve(customDir || process.env.AI_STATE_DIR || path.join(process.cwd(), "data"));
    this.baseDir = root;
    const candidate = path.resolve(root, STATE_FILENAME);
    if (!candidate.startsWith(root + path.sep)) {
      throw new Error("Refusing to write AI state outside configured state directory.");
    }
    this.statePath = candidate;
    this.state = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedState {
    if (!this.enabled || !fs.existsSync(this.statePath)) {
      return { version: 1, savedAt: new Date().toISOString() };
    }
    try {
      const raw = fs.readFileSync(this.statePath, "utf-8");
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const obj = parsed as Partial<PersistedState>;
        return {
          version: typeof obj.version === "number" ? obj.version : 1,
          savedAt: typeof obj.savedAt === "string" ? obj.savedAt : new Date().toISOString(),
          memory: obj.memory && typeof obj.memory === "object" ? obj.memory : undefined,
          farmTools: obj.farmTools && typeof obj.farmTools === "object" ? obj.farmTools : undefined,
          notifications:
            obj.notifications && typeof obj.notifications === "object" ? obj.notifications : undefined,
          prices: obj.prices && typeof obj.prices === "object" ? obj.prices : undefined,
          kidProgress:
            obj.kidProgress && typeof obj.kidProgress === "object" ? obj.kidProgress : undefined,
        };
      }
    } catch (error) {
      console.warn(
        "[persistence] Could not read saved AI state, starting fresh:",
        error instanceof Error ? error.message : error,
      );
    }
    return { version: 1, savedAt: new Date().toISOString() };
  }

  getSection<T>(section: keyof Omit<PersistedState, "version" | "savedAt">): T | undefined {
    return this.state[section] as T | undefined;
  }

  private readonly exporters = new Map<
    keyof Omit<PersistedState, "version" | "savedAt">,
    () => Record<string, unknown>
  >();

  registerExporter(
    section: keyof Omit<PersistedState, "version" | "savedAt">,
    exporter: () => Record<string, unknown>,
  ): void {
    this.exporters.set(section, exporter);
  }

  markDirty(): void {
    this.scheduleSave();
  }

  setSection(
    section: keyof Omit<PersistedState, "version" | "savedAt">,
    value: Record<string, unknown>,
  ): void {
    this.state[section] = value;
    this.scheduleSave();
  }

  scheduleSave(): void {
    if (!this.enabled || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.flushSync();
    }, 150);
    this.saveTimer.unref?.();
  }

  flushSync(): void {
    if (!this.enabled) return;
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      for (const [section, exporter] of this.exporters.entries()) {
        this.state[section] = exporter();
      }
      fs.mkdirSync(this.baseDir, { recursive: true, mode: 0o700 });
      this.state.savedAt = new Date().toISOString();
      const tmpPath = path.resolve(
        this.baseDir,
        `${STATE_FILENAME}.${process.pid}.${Date.now()}.tmp`,
      );
      if (!tmpPath.startsWith(this.baseDir + path.sep)) {
        throw new Error("Invalid temporary state path.");
      }
      const payload = JSON.stringify(this.state);
      const fd = fs.openSync(
        tmpPath,
        fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_TRUNC,
        0o600,
      );
      try {
        fs.fchmodSync(fd, 0o600);
        fs.writeFileSync(fd, payload, "utf-8");
      } finally {
        fs.closeSync(fd);
      }
      fs.renameSync(tmpPath, this.statePath);
    } catch (error) {
      console.warn(
        "[persistence] Could not persist AI state:",
        error instanceof Error ? error.message : error,
      );
    }
  }

  get filePath(): string {
    return this.statePath;
  }

  get isEnabled(): boolean {
    return this.enabled;
  }
}
