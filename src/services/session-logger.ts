import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";

export interface SessionLogEvent {
  event: string;
  sessionId: string;
  timestamp: string;
  [key: string]: unknown;
}

export class SessionLogger {
  constructor(private readonly filePath: string) {}

  async log(
    event: string,
    sessionId: string,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });

    const entry: SessionLogEvent = {
      event,
      sessionId,
      timestamp: new Date().toISOString(),
      ...details,
    };

    await appendFile(
      this.filePath,
      `${JSON.stringify(entry)}\n`,
      "utf8",
    );
  }
}
