import {
  mkdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export type SessionStatus = "active" | "completed";

export interface SessionStateDocument {
  version: 1;
  sessionId: string;
  startedAt: string;
  endsAt: string;
  durationMs: number;
  cycleNumber: number;
  consecutiveFailures: number;
  status: SessionStatus;
  updatedAt: string;
  reason?: string;
}

export interface SessionInitialization {
  state: SessionStateDocument;
  resumed: boolean;
}

export class SessionState {
  private document: SessionStateDocument | undefined;

  constructor(private readonly filePath: string) {
    if (!filePath.trim()) {
      throw new Error("Session state path is required.");
    }
  }

  async initialize(durationMs: number): Promise<SessionInitialization> {
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      throw new Error("Session duration must be a positive number.");
    }

    if (this.document) {
      throw new Error("Session state is already initialized.");
    }

    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);

      if (!this.isValidDocument(parsed)) {
        throw new Error("Session state has an invalid format.");
      }

      if (parsed.status === "active") {
        this.document = parsed;
        return { state: this.snapshot(), resumed: true };
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    const now = new Date();
    const startedAt = now.toISOString();

    this.document = {
      version: 1,
      sessionId: randomUUID(),
      startedAt,
      endsAt: new Date(now.getTime() + durationMs).toISOString(),
      durationMs,
      cycleNumber: 0,
      consecutiveFailures: 0,
      status: "active",
      updatedAt: startedAt,
    };

    await this.persist();

    return { state: this.snapshot(), resumed: false };
  }

  getState(): SessionStateDocument {
    return this.snapshot();
  }

  async recordCycleStarted(): Promise<number> {
    this.assertActive();
    this.current.cycleNumber += 1;
    await this.persist();
    return this.current.cycleNumber;
  }

  async recordCycleSuccess(): Promise<void> {
    this.assertActive();
    this.current.consecutiveFailures = 0;
    await this.persist();
  }

  async recordCycleFailure(): Promise<number> {
    this.assertActive();
    this.current.consecutiveFailures += 1;
    await this.persist();
    return this.current.consecutiveFailures;
  }

  async complete(reason: string): Promise<void> {
    this.assertActive();

    if (!reason.trim()) {
      throw new Error("Session completion reason is required.");
    }

    this.current.status = "completed";
    this.current.reason = reason;
    await this.persist();
  }

  private snapshot(): SessionStateDocument {
    return { ...this.current };
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });

    this.current.updatedAt = new Date().toISOString();

    const temporaryPath = `${this.filePath}.${process.pid}.tmp`;

    await writeFile(
      temporaryPath,
      JSON.stringify(this.current, null, 2),
      "utf8",
    );

    await rename(temporaryPath, this.filePath);
  }

  private assertInitialized(): void {
    if (!this.document) {
      throw new Error("Call initialize() before using session state.");
    }
  }

  private get current(): SessionStateDocument {
    this.assertInitialized();

    if (!this.document) {
      throw new Error("Session state is not initialized.");
    }

    return this.document;
  }

  private assertActive(): void {
    if (this.current.status !== "active") {
      throw new Error("Session is already completed.");
    }
  }

  private isValidDocument(
    value: unknown,
  ): value is SessionStateDocument {
    if (!value || typeof value !== "object") return false;

    const candidate = value as SessionStateDocument;

    return (
      candidate.version === 1 &&
      typeof candidate.sessionId === "string" &&
      candidate.sessionId.length > 0 &&
      typeof candidate.startedAt === "string" &&
      Number.isFinite(Date.parse(candidate.startedAt)) &&
      typeof candidate.endsAt === "string" &&
      Number.isFinite(Date.parse(candidate.endsAt)) &&
      Number.isFinite(candidate.durationMs) &&
      candidate.durationMs > 0 &&
      Number.isSafeInteger(candidate.cycleNumber) &&
      candidate.cycleNumber >= 0 &&
      Number.isSafeInteger(candidate.consecutiveFailures) &&
      candidate.consecutiveFailures >= 0 &&
      (candidate.status === "active" ||
        candidate.status === "completed") &&
      typeof candidate.updatedAt === "string" &&
      Number.isFinite(Date.parse(candidate.updatedAt)) &&
      (candidate.reason === undefined ||
        typeof candidate.reason === "string")
    );
  }
}
