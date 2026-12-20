import {
  mkdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";

export type LedgerTaskStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "failed"
  | "awaiting_approval"
  | "rejected"
  | "interrupted";

export interface TaskLedgerEntry {
  taskId: string;
  status: LedgerTaskStatus;
  attempts: number;
  firstSeenAt: string;
  lastSeenAt: string;
  updatedAt: string;
  summary?: string;
}

interface TaskLedgerDocument {
  version: 1;
  updatedAt: string;
  entries: Record<string, TaskLedgerEntry>;
}

const VALID_STATUSES = new Set<LedgerTaskStatus>([
  "pending",
  "in_progress",
  "completed",
  "failed",
  "awaiting_approval",
  "rejected",
  "interrupted",
]);

export class TaskLedger {
  private document: TaskLedgerDocument = {
    version: 1,
    updatedAt: new Date().toISOString(),
    entries: {},
  };

  private initialized = false;

  constructor(private readonly filePath: string) {
    if (!filePath.trim()) {
      throw new Error("Task ledger path is required.");
    }
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);

      if (!this.isValidDocument(parsed)) {
        throw new Error("Task ledger has an unsupported or invalid format.");
      }

      this.document = parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }

      await this.persist();
    }

    this.initialized = true;
  }

  getEntry(taskId: string): TaskLedgerEntry | undefined {
    this.assertInitialized();
    return this.document.entries[taskId];
  }

  isEligible(taskId: string): boolean {
    this.assertInitialized();

    const entry = this.document.entries[taskId];

    return !entry || entry.status === "pending";
  }

  async recordSeen(taskId: string): Promise<void> {
    this.assertInitialized();
    this.validateTaskId(taskId);

    const now = new Date().toISOString();
    const existing = this.document.entries[taskId];

    if (existing) {
      existing.lastSeenAt = now;
    } else {
      this.document.entries[taskId] = {
        taskId,
        status: "pending",
        attempts: 0,
        firstSeenAt: now,
        lastSeenAt: now,
        updatedAt: now,
      };
    }

    await this.persist();
  }

  async markClassified(
    taskId: string,
    status: "awaiting_approval" | "rejected",
    summary?: string,
  ): Promise<void> {
    this.assertInitialized();

    const existing = this.document.entries[taskId];

    if (!existing || existing.status !== "pending") {
      throw new Error(
        `Task ${taskId} cannot be classified from its current status.`,
      );
    }

    const now = new Date().toISOString();

    this.document.entries[taskId] = {
      ...existing,
      status,
      updatedAt: now,
      lastSeenAt: now,
      ...(summary ? { summary } : {}),
    };

    await this.persist();
  }

  async markStarted(taskId: string): Promise<void> {
    this.assertInitialized();
    this.validateTaskId(taskId);

    const now = new Date().toISOString();
    const existing = this.document.entries[taskId];

    if (existing && existing.status !== "pending") {
      throw new Error(
        `Task ${taskId} is not eligible to start from status ${existing.status}.`,
      );
    }

    this.document.entries[taskId] = {
      taskId,
      status: "in_progress",
      attempts: (existing?.attempts ?? 0) + 1,
      firstSeenAt: existing?.firstSeenAt ?? now,
      lastSeenAt: now,
      updatedAt: now,
    };

    await this.persist();
  }

  async markFinished(
    taskId: string,
    status: Exclude<LedgerTaskStatus, "in_progress" | "interrupted">,
    summary?: string,
  ): Promise<void> {
    this.assertInitialized();

    const existing = this.document.entries[taskId];

    if (!existing || existing.status !== "in_progress") {
      throw new Error(`Task ${taskId} is not currently in progress.`);
    }

    const now = new Date().toISOString();

    this.document.entries[taskId] = {
      ...existing,
      status,
      updatedAt: now,
      lastSeenAt: now,
      ...(summary ? { summary } : {}),
    };

    await this.persist();
  }

  async markInterruptedTasks(): Promise<string[]> {
    this.assertInitialized();

    const interrupted: string[] = [];
    const now = new Date().toISOString();

    for (const entry of Object.values(this.document.entries)) {
      if (entry.status === "in_progress") {
        entry.status = "interrupted";
        entry.updatedAt = now;
        interrupted.push(entry.taskId);
      }
    }

    if (interrupted.length > 0) {
      await this.persist();
    }

    return interrupted;
  }


  async resolveInterrupted(
    taskId: string,
    status: "completed" | "failed" | "awaiting_approval",
    summary: string,
  ): Promise<void> {
    this.assertInitialized();

    const existing = this.document.entries[taskId];

    if (!existing || existing.status !== "interrupted") {
      throw new Error(
        `Task ${taskId} is not currently interrupted.`,
      );
    }

    const now = new Date().toISOString();

    this.document.entries[taskId] = {
      ...existing,
      status,
      summary,
      updatedAt: now,
      lastSeenAt: now,
    };

    await this.persist();
  }


  getEntries(): TaskLedgerEntry[] {
    this.assertInitialized();
    return Object.values(this.document.entries);
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });

    this.document.updatedAt = new Date().toISOString();

    const temporaryPath = `${this.filePath}.${process.pid}.tmp`;

    await writeFile(
      temporaryPath,
      JSON.stringify(this.document, null, 2),
      "utf8",
    );

    await rename(temporaryPath, this.filePath);
  }

  private isValidDocument(value: unknown): value is TaskLedgerDocument {
    if (!value || typeof value !== "object") return false;

    const candidate = value as TaskLedgerDocument;

    if (
      candidate.version !== 1 ||
      !candidate.entries ||
      typeof candidate.entries !== "object"
    ) {
      return false;
    }

    return Object.entries(candidate.entries).every(([key, entry]) =>
      key === entry.taskId &&
      typeof entry.taskId === "string" &&
      VALID_STATUSES.has(entry.status) &&
      Number.isInteger(entry.attempts) &&
      typeof entry.firstSeenAt === "string" &&
      typeof entry.lastSeenAt === "string" &&
      typeof entry.updatedAt === "string"
    );
  }

  private validateTaskId(taskId: string): void {
    if (!taskId.trim()) {
      throw new Error("Task ID cannot be empty.");
    }
  }

  private assertInitialized(): void {
    if (!this.initialized) {
      throw new Error("Call initialize() before using the task ledger.");
    }
  }
}
