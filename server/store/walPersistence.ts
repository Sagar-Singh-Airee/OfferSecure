import fs from "node:fs";
import path from "node:path";
import { WAL_COMPACT_THRESHOLD } from "../constants.js";
import type { SerializedSnapshot, WalEntry } from "../persistence.js";

/**
 * Manages append-only NDJSON write-ahead logging, atomic temp-file snapshot compaction,
 * and generation-fenced async flush synchronization.
 */
export class WalPersistenceManager {
  private dataFilePath: string;
  private walCount = 0;
  private compactTimer: NodeJS.Immediate | null = null;
  private pendingWalLines: string[] = [];
  private walChain: Promise<void> = Promise.resolve();
  private walDirReady = false;
  private walGeneration = 0;

  constructor(dataFilePath = ":memory:") {
    this.dataFilePath = dataFilePath;
  }

  get path(): string {
    return this.dataFilePath;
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

  /** Queues a single mutation record for async NDJSON WAL append and triggers periodic compaction. */
  append(entry: WalEntry, onAutoCompact: () => void): void {
    if (!this.isPersistent) return;
    this.pendingWalLines.push(`${JSON.stringify(entry)}\n`);
    this.walCount += 1;
    if (this.pendingWalLines.length === 1) {
      const scheduledGen = this.walGeneration;
      this.walChain = this.walChain
        .then(() => this.drainPendingWalAsync(scheduledGen))
        .catch((err) => {
          console.error("Failed async WAL append:", err);
        });
    }
    if (this.walCount >= WAL_COMPACT_THRESHOLD && !this.compactTimer) {
      this.compactTimer = setImmediate(() => {
        this.compactTimer = null;
        onAutoCompact();
      });
    }
  }

  private async drainPendingWalAsync(expectedGeneration = this.walGeneration): Promise<void> {
    if (!this.isPersistent) {
      this.pendingWalLines = [];
      return;
    }
    while (this.pendingWalLines.length > 0) {
      if (expectedGeneration !== this.walGeneration) {
        return;
      }
      const batch = this.pendingWalLines.splice(0).join("");
      if (!this.walDirReady) {
        await fs.promises.mkdir(path.dirname(this.dataFilePath), { recursive: true, mode: 0o700 });
        if (expectedGeneration !== this.walGeneration) {
          return;
        }
        this.walDirReady = true;
      }
      const handle = await fs.promises.open(this.walFilePath, "a", 0o600);
      try {
        if (expectedGeneration !== this.walGeneration) {
          return;
        }
        await handle.write(batch, null, "utf8");
      } finally {
        await handle.close();
      }
    }
  }

  /** Awaits completion of all queued async WAL write operations. */
  async flushAsync(): Promise<void> {
    this.clearCompactTimer();
    if (this.pendingWalLines.length > 0) {
      this.walChain = this.walChain
        .then(() => this.drainPendingWalAsync())
        .catch((err) => {
          console.error("Failed async WAL flush:", err);
        });
    }
    await this.walChain;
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
    this.pendingWalLines = [];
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
