import fs from "node:fs";
import path from "node:path";
import { WAL_COMPACT_THRESHOLD } from "../constants.js";
import type { SerializedSnapshot, WalEntry } from "../persistence.js";

const TRANSIENT_IO_ERROR_CODES: ReadonlySet<string> = new Set([
  "EAGAIN",
  "EBUSY",
  "EINTR",
  "EMFILE",
  "ENFILE",
  "ENOBUFS",
  "ETIMEDOUT",
  "EWOULDBLOCK",
]);

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}

function isTransientIoError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;
  const code = (err as NodeJS.ErrnoException).code;
  return typeof code === "string" && TRANSIENT_IO_ERROR_CODES.has(code);
}

function delayMs(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Summary returned by `flushAsync` reporting whether all queued WAL entries were persisted. */
export interface WalFlushResult {
  persisted: boolean;
  pendingCount: number;
  error: Error | null;
}

/** Options controlling `flushAsync` failure propagation vs status-only reporting. */
export interface WalFlushOptions {
  throwOnError?: boolean;
}

/** Configuration overrides for WAL transient-error retry behavior. */
export interface WalPersistenceOptions {
  maxTransientRetries?: number;
  retryDelayMs?: number;
}

/**
 * Manages append-only NDJSON write-ahead logging, atomic temp-file snapshot compaction,
 * transient retry recovery, and generation-fenced async flush synchronization.
 */
export class WalPersistenceManager {
  private dataFilePath: string;
  private readonly maxTransientRetries: number;
  private readonly retryDelayMs: number;
  private walCount = 0;
  private compactTimer: NodeJS.Immediate | null = null;
  private pendingWalLines: string[] = [];
  private walChain: Promise<void> = Promise.resolve();
  private walDirReady = false;
  private walGeneration = 0;
  private drainScheduled = false;
  private lastError: Error | null = null;

  constructor(dataFilePath = ":memory:", options: WalPersistenceOptions = {}) {
    this.dataFilePath = dataFilePath;
    this.maxTransientRetries = Math.max(0, options.maxTransientRetries ?? 3);
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 15);
  }

  get path(): string {
    return this.dataFilePath;
  }

  get pendingCount(): number {
    return this.pendingWalLines.length;
  }

  get lastPersistenceError(): Error | null {
    return this.lastError;
  }

  setDataFilePath(dataFilePath: string): void {
    this.dataFilePath = dataFilePath;
    this.walDirReady = false;
  }

  get walFilePath(): string {
    return `${this.dataFilePath}.wal.ndjson`;
  }

  private get isPersistent(): boolean {
    return Boolean(this.dataFilePath && this.dataFilePath !== ":memory:");
  }

  private scheduleDrain(): void {
    if (this.drainScheduled || this.pendingWalLines.length === 0) return;
    this.drainScheduled = true;
    const scheduledGen = this.walGeneration;
    const nextChain = this.walChain
      .catch(() => undefined)
      .then(async () => {
        try {
          await this.drainPendingWalAsync(scheduledGen);
        } finally {
          this.drainScheduled = false;
        }
      });
    // Guard against unhandledRejection if an unawaited background append fails before flushAsync();
    // pending lines and lastError stay intact so flushAsync() retries or propagates the failure.
    nextChain.catch((err) => {
      this.lastError = toError(err);
    });
    this.walChain = nextChain;
  }

  /** Queues a single mutation record for async NDJSON WAL append and triggers periodic compaction. */
  append(entry: WalEntry, onAutoCompact: () => void): void {
    if (!this.isPersistent) return;
    this.pendingWalLines.push(`${JSON.stringify(entry)}\n`);
    this.walCount += 1;
    this.scheduleDrain();
    if (this.walCount >= WAL_COMPACT_THRESHOLD && !this.compactTimer) {
      this.compactTimer = setImmediate(() => {
        this.compactTimer = null;
        onAutoCompact();
      });
    }
  }

  private async writeBatchOnce(batch: string, expectedGeneration: number): Promise<boolean> {
    if (expectedGeneration !== this.walGeneration) {
      return false;
    }
    if (!this.walDirReady) {
      await fs.promises.mkdir(path.dirname(this.dataFilePath), { recursive: true, mode: 0o700 });
      if (expectedGeneration !== this.walGeneration) {
        return false;
      }
      this.walDirReady = true;
    }
    const handle = await fs.promises.open(this.walFilePath, "a", 0o600);
    try {
      if (expectedGeneration !== this.walGeneration) {
        return false;
      }
      await handle.write(batch, null, "utf8");
      return expectedGeneration === this.walGeneration;
    } finally {
      await handle.close();
    }
  }

  private async writeWithRetry(batch: string, expectedGeneration: number): Promise<boolean> {
    let attempt = 0;
    while (true) {
      try {
        return await this.writeBatchOnce(batch, expectedGeneration);
      } catch (err) {
        this.walDirReady = false;
        if (expectedGeneration !== this.walGeneration) {
          return false;
        }
        if (isTransientIoError(err) && attempt < this.maxTransientRetries) {
          attempt += 1;
          await delayMs(this.retryDelayMs * attempt);
          continue;
        }
        this.lastError = toError(err);
        throw this.lastError;
      }
    }
  }

  private async drainPendingWalAsync(expectedGeneration = this.walGeneration): Promise<void> {
    if (!this.isPersistent) {
      this.pendingWalLines = [];
      this.lastError = null;
      return;
    }
    while (this.pendingWalLines.length > 0) {
      if (expectedGeneration !== this.walGeneration) {
        return;
      }
      const batchCount = this.pendingWalLines.length;
      const batch = this.pendingWalLines.slice(0, batchCount).join("");
      const committed = await this.writeWithRetry(batch, expectedGeneration);
      if (!committed || expectedGeneration !== this.walGeneration) {
        return;
      }
      // Remove only the slice actually written after disk write completes cleanly.
      this.pendingWalLines.splice(0, batchCount);
      this.lastError = null;
    }
  }

  /**
   * Awaits completion of queued WAL writes, retrying any preserved failed entries,
   * and reports whether all queued writes were persisted.
   */
  async flushAsync(options: WalFlushOptions = {}): Promise<WalFlushResult> {
    const throwOnError = options.throwOnError ?? true;
    this.clearCompactTimer();

    try {
      if (this.drainScheduled) {
        await this.walChain;
      }
      if (this.pendingWalLines.length > 0) {
        const flushGen = this.walGeneration;
        const flushChain = this.walChain
          .catch(() => undefined)
          .then(() => this.drainPendingWalAsync(flushGen));
        this.walChain = flushChain;
        await flushChain;
      } else if (this.lastError) {
        throw this.lastError;
      }
      return {
        persisted: true,
        pendingCount: this.pendingWalLines.length,
        error: null,
      };
    } catch (err) {
      const normalized = toError(err);
      this.lastError = normalized;
      if (throwOnError) {
        throw normalized;
      }
      return {
        persisted: false,
        pendingCount: this.pendingWalLines.length,
        error: normalized,
      };
    }
  }

  clearCompactTimer(): void {
    if (this.compactTimer) {
      clearImmediate(this.compactTimer);
      this.compactTimer = null;
    }
  }

  /** Atomically writes a compacted snapshot via temp-file rename and truncates the active WAL file. */
  compactSnapshotSync(buildSnapshot: () => SerializedSnapshot): void {
    if (!this.isPersistent) return;
    this.walGeneration += 1;
    const dir = path.dirname(this.dataFilePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.walDirReady = true;

    const tmpPath = `${this.dataFilePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(buildSnapshot()), { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tmpPath, this.dataFilePath);

    // Unlink before recreating so any already-in-flight libuv write targets the detached inode
    // rather than appending stale pre-compaction entries into the fresh WAL file.
    if (fs.existsSync(this.walFilePath)) {
      fs.rmSync(this.walFilePath, { force: true });
    }
    fs.writeFileSync(this.walFilePath, "", { encoding: "utf8", mode: 0o600 });
    this.pendingWalLines = [];
    this.lastError = null;
    this.walCount = 0;
  }

  /** Loads snapshot JSON and replays valid NDJSON WAL lines if present on disk. */
  loadFromDisk(
    onReset: () => void,
    onHydrateSnapshot: (snapshot: Partial<SerializedSnapshot>) => void,
    onReplayEntry: (entry: WalEntry) => void,
  ): boolean {
    if (!this.isPersistent) return false;
    const hasSnapshot = fs.existsSync(this.dataFilePath);
    const hasWal = fs.existsSync(this.walFilePath);
    if (!hasSnapshot && !hasWal) return false;

    onReset();
    if (hasSnapshot) {
      const raw = fs.readFileSync(this.dataFilePath, "utf8").trim();
      if (raw) {
        onHydrateSnapshot(JSON.parse(raw) as Partial<SerializedSnapshot>);
      }
    }
    if (hasWal) {
      const walRaw = fs.readFileSync(this.walFilePath, "utf8");
      let replayed = 0;
      for (const line of walRaw.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const entry = JSON.parse(trimmed) as WalEntry;
          replayed += 1;
          onReplayEntry(entry);
        } catch {
          console.warn("Skipping corrupted/partial WAL line during recovery.");
        }
      }
      this.walCount = replayed;
    }
    return true;
  }
}
