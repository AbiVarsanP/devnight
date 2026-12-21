import { describe, expect, it } from "vitest";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionState } from "../../src/storage/session-state.js";

describe("SessionState", () => {
  it("creates and persists a new session", async () => {
    const directory = await mkdtemp(join(tmpdir(), "devnight-session-"));

    try {
      const store = new SessionState(join(directory, "active-session.json"));
      const result = await store.initialize(60_000);

      expect(result.resumed).toBe(false);
      expect(result.state.status).toBe("active");
      expect(result.state.cycleNumber).toBe(0);

      const saved = JSON.parse(
        await readFile(join(directory, "active-session.json"), "utf8"),
      );

      expect(saved.sessionId).toBe(result.state.sessionId);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("resumes an active session without resetting progress", async () => {
    const directory = await mkdtemp(join(tmpdir(), "devnight-session-"));

    try {
      const filePath = join(directory, "active-session.json");
      const first = new SessionState(filePath);
      const created = await first.initialize(60_000);

      await first.recordCycleStarted();
      await first.recordCycleFailure();

      const restarted = new SessionState(filePath);
      const resumed = await restarted.initialize(120_000);

      expect(resumed.resumed).toBe(true);
      expect(resumed.state.sessionId).toBe(created.state.sessionId);
      expect(resumed.state.cycleNumber).toBe(1);
      expect(resumed.state.consecutiveFailures).toBe(1);
      expect(resumed.state.durationMs).toBe(60_000);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("resets consecutive failures after a successful cycle", async () => {
    const directory = await mkdtemp(join(tmpdir(), "devnight-session-"));

    try {
      const store = new SessionState(join(directory, "active-session.json"));
      await store.initialize(60_000);

      await store.recordCycleFailure();
      await store.recordCycleFailure();
      await store.recordCycleSuccess();

      expect(store.getState().consecutiveFailures).toBe(0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("creates a new session after the previous one is completed", async () => {
    const directory = await mkdtemp(join(tmpdir(), "devnight-session-"));

    try {
      const filePath = join(directory, "active-session.json");
      const first = new SessionState(filePath);
      const original = await first.initialize(60_000);

      await first.complete("graceful_shutdown");

      const next = new SessionState(filePath);
      const created = await next.initialize(60_000);

      expect(created.resumed).toBe(false);
      expect(created.state.sessionId).not.toBe(original.state.sessionId);
      expect(created.state.cycleNumber).toBe(0);
      expect(created.state.consecutiveFailures).toBe(0);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("rejects corrupted persisted session state", async () => {
    const directory = await mkdtemp(join(tmpdir(), "devnight-session-"));

    try {
      const filePath = join(directory, "active-session.json");
      await writeFile(filePath, "{invalid json");

      const store = new SessionState(filePath);

      await expect(store.initialize(60_000)).rejects.toThrow();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});