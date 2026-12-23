import {
  mkdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import { dirname } from "node:path";

export const DEFAULT_MAX_CODING_ATTEMPTS = 10;

interface CodingBudgetDocument {
  version: 1;
  maxAttempts: number;
  reservedAttempts: number;
  updatedAt: string;
}

export class CodingBudget {
  private document: CodingBudgetDocument;

  private initialized = false;

  constructor(
    private readonly filePath: string,
    private readonly maxAttempts = DEFAULT_MAX_CODING_ATTEMPTS,
  ) {
    if (!filePath.trim()) {
      throw new Error("Coding budget path is required.");
    }

    if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
      throw new Error("Maximum coding attempts must be a positive integer.");
    }

    // Initialize the document using the configured attempt limit.
    this.document = {
      version: 1,
      maxAttempts,
      reservedAttempts: 0,
      updatedAt: new Date().toISOString(),
    };
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;

    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);

      if (!this.isValidDocument(parsed)) {
        throw new Error("Coding budget has an invalid format.");
      }

      if (parsed.maxAttempts !== this.maxAttempts) {
        throw new Error("Stored coding budget limit does not match configuration.");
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

  get reservedAttempts(): number {
    this.assertInitialized();
    return this.document.reservedAttempts;
  }

  get remainingAttempts(): number {
    this.assertInitialized();
    return Math.max(
      0,
      this.document.maxAttempts - this.document.reservedAttempts,
    );
  }

  async reserveAttempt(): Promise<number> {
    this.assertInitialized();

    if (this.remainingAttempts <= 0) {
      throw new Error("Session coding-attempt budget exhausted.");
    }

    this.document.reservedAttempts += 1;
    await this.persist();

    return this.document.reservedAttempts;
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

  private isValidDocument(value: unknown): value is CodingBudgetDocument {
    if (!value || typeof value !== "object") return false;

    const candidate = value as CodingBudgetDocument;

    return (
      candidate.version === 1 &&
      Number.isSafeInteger(candidate.maxAttempts) &&
      candidate.maxAttempts > 0 &&
      Number.isSafeInteger(candidate.reservedAttempts) &&
      candidate.reservedAttempts >= 0 &&
      candidate.reservedAttempts <= candidate.maxAttempts &&
      typeof candidate.updatedAt === "string"
    );
  }

  private assertInitialized(): void {
    if (!this.initialized) {
      throw new Error("Call initialize() before using the coding budget.");
    }
  }
}
