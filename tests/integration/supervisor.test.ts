import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CodingBudget } from "../../src/storage/coding-budget.js";
import { SessionState } from "../../src/storage/session-state.js";

const mocks = vi.hoisted(() => ({
  runCycle: vi.fn(),
}));

vi.mock("../../src/controller.js", () => ({
  runMaintenanceCycleLocked: mocks.runCycle,
}));

import { runSupervisor } from "../../src/supervisor.js";
import type { DevNightConfig } from "../../src/config/env.js";

describe("DevNight supervisor", () => {
  let directory: string;

  const config: DevNightConfig = {
    githubOwner: "test-owner",
    githubRepo: "test-repo",
    workspacePath: ".",
    scanIntervalMs: 60_000,
  };

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "devnight-supervisor-"));
    vi.clearAllMocks();
    mocks.runCycle.mockResolvedValue("succeeded");
  });

  afterEach(async () => {
    process.removeAllListeners("SIGINT");
    process.removeAllListeners("SIGTERM");
    await rm(directory, { recursive: true, force: true });
  });

  it("runs a cycle and records session completion", async () => {
    const logFilePath = join(directory, "logs", "session.jsonl");

    await runSupervisor(config, {
      durationMs: 1000,
      storageDirectory: join(directory, "runs"),
      logFilePath,
    });

    expect(mocks.runCycle).toHaveBeenCalledTimes(1);

    const events = (await readFile(logFilePath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(events.map((event) => event.event)).toEqual([
      "session_started",
      "cycle_started",
      "cycle_completed",
      "session_stopped",
    ]);
    expect(events[2].status).toBe("succeeded");
    expect(events[3].reason).toBe("duration_elapsed");
    const sessionDirectories = await readdir(
      join(directory, "runs", "sessions"),
    );
    expect(sessionDirectories).toHaveLength(1);
    const sessionDirectory = join(
      directory,
      "runs",
      "sessions",
      sessionDirectories[0],
    );
    const reportJson = JSON.parse(
      await readFile(
        join(sessionDirectory, "morning-report.json"),
        "utf8",
      ),
    );
    const reportMarkdown = await readFile(
      join(sessionDirectory, "morning-report.md"),
      "utf8",
    );
    const sessionLog = await readFile(
      join(sessionDirectory, "events.jsonl"),
      "utf8",
    );
    expect(reportJson.summary.total).toBe(0);
    expect(reportJson.summary.cyclesStarted).toBe(1);
    expect(reportJson.summary.cyclesCompleted).toBe(1);
    expect(reportMarkdown).toContain("# DevNight Morning Report");
    expect(sessionLog).toContain('"event":"session_started"');
    expect(sessionLog).toContain('"event":"session_stopped"');
  });

  it("gracefully stops after Ctrl+C without starting another cycle", async () => {
    const logFilePath = join(directory, "logs", "session.jsonl");

    mocks.runCycle.mockImplementation(async () => {
      process.emit("SIGINT");
      return "waiting";
    });

    await runSupervisor(config, {
      durationMs: 60_000,
      storageDirectory: join(directory, "runs"),
      logFilePath,
    });

    expect(mocks.runCycle).toHaveBeenCalledTimes(1);

    const events = (await readFile(logFilePath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(events.at(-1).event).toBe("session_stopped");
    expect(events.at(-1).reason).toBe("graceful_shutdown");
  });

  it("does not start a cycle when a resumed session has exhausted its coding budget", async () => {
    const storageDirectory = join(directory, "runs");
    const sessionState = new SessionState(
      join(storageDirectory, "active-session.json"),
    );

    const initialization = await sessionState.initialize(60_000);
    const sessionId = initialization.state.sessionId;

    const codingBudget = new CodingBudget(
      join(
        storageDirectory,
        "sessions",
        sessionId,
        "coding-budget.json",
      ),
    );

    await codingBudget.initialize();

    for (let attempt = 0; attempt < 10; attempt += 1) {
      await codingBudget.reserveAttempt();
    }

    expect(codingBudget.remainingAttempts).toBe(0);

    const sessionDirectory = join(
      storageDirectory,
      "sessions",
      sessionId,
    );

    await writeFile(
      join(sessionDirectory, "events.jsonl"),
      `${JSON.stringify({
        event: "session_started",
        sessionId,
        timestamp: new Date().toISOString(),
      })}\n${JSON.stringify({
        event: "session_stopped",
        sessionId,
        timestamp: new Date().toISOString(),
        reason: "previous_shutdown",
      })}\n`,
      "utf8",
    );

    const logFilePath = join(directory, "logs", "session.jsonl");

    await runSupervisor(config, {
      durationMs: 60_000,
      storageDirectory,
      logFilePath,
    });

    expect(mocks.runCycle).not.toHaveBeenCalled();

    const events = (await readFile(logFilePath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

    expect(events.some((event) => event.event === "session_resumed")).toBe(true);

    const stoppedEvents = events.filter(
      (event) => event.event === "session_stopped",
    );

    expect(stoppedEvents).toHaveLength(1);
    expect(stoppedEvents[0].reason).toBe("coding_budget_exhausted");
  });

  it("rejects an invalid session duration", async () => {
    await expect(
      runSupervisor(config, {
        durationMs: 0,
        storageDirectory: join(directory, "runs"),
        logFilePath: join(directory, "logs", "session.jsonl"),
      }),
    ).rejects.toThrow("Session duration must be a positive number.");

    expect(mocks.runCycle).not.toHaveBeenCalled();
  });

  it("writes a morning report when session logging fails", async () => {
    const logFilePath = join(directory, "logs", "session.jsonl");

    // A directory at the log-file path forces the logger to fail.
    await import("node:fs/promises").then(({ mkdir }) =>
      mkdir(logFilePath, { recursive: true }),
    );

    await expect(
      runSupervisor(config, {
        durationMs: 1000,
        storageDirectory: join(directory, "runs"),
        logFilePath,
      }),
    ).rejects.toThrow();

    const sessionDirectories = await readdir(
      join(directory, "runs", "sessions"),
    );

    expect(sessionDirectories).toHaveLength(1);

    const sessionDirectory = join(
      directory,
      "runs",
      "sessions",
      sessionDirectories[0],
    );

    const report = await readFile(
      join(sessionDirectory, "morning-report.md"),
      "utf8",
    );

    expect(report).toContain("# DevNight Morning Report");
  });
});
