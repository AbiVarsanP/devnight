import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionLogger } from "../../src/services/session-logger.js";

describe("SessionLogger", () => {
  let directory: string | undefined;

  afterEach(async () => {
    if (directory) {
      await rm(directory, { recursive: true, force: true });
      directory = undefined;
    }
  });

  it("appends structured events as JSONL", async () => {
    directory = await mkdtemp(join(tmpdir(), "devnight-session-"));
    const filePath = join(directory, "logs", "session.jsonl");
    const logger = new SessionLogger(filePath);

    await logger.log("session_started", "session-123", {
      durationMs: 21_600_000,
    });
    await logger.log("cycle_completed", "session-123", {
      status: "succeeded",
    });

    const lines = (await readFile(filePath, "utf8"))
      .trim()
      .split("\n");
    const events = lines.map((line) => JSON.parse(line));

    expect(events).toHaveLength(2);
    expect(events[0].event).toBe("session_started");
    expect(events[0].sessionId).toBe("session-123");
    expect(events[0].durationMs).toBe(21_600_000);
    expect(events[1].event).toBe("cycle_completed");
    expect(events[1].status).toBe("succeeded");
    expect(events.every((entry) =>
      !Number.isNaN(Date.parse(entry.timestamp))
    )).toBe(true);
  });
});
