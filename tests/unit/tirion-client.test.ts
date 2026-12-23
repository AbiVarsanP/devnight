import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

const { spawnMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
}));

vi.mock("node:child_process", () => ({
  spawn: spawnMock,
}));

import { runTirion } from "../../src/services/tirion-client.js";

function mockChild(
  stdoutText: string,
  exitCode: number,
) {
  const child = new EventEmitter() as any;

  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = vi.fn(() => true);

  queueMicrotask(() => {
    child.stdout.write(stdoutText);
    child.stdout.end();
    child.stderr.end();
    child.emit("close", exitCode, null);
  });

  return child;
}

function successfulOutput() {
  return [
    JSON.stringify({
      type: "stream_header",
      data: { session_id: "test-session" },
    }),
    JSON.stringify({
      type: "completed",
      data: { text: "DEVNIGHT_OK" },
    }),
    JSON.stringify({
      type: "run_outcome",
      data: { outcome: { status: "completed" } },
    }),
  ].join("\n");
}

describe("runTirion", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("rejects empty prompts", async () => {
    await expect(runTirion("   ")).rejects.toThrow(
      "Tirion prompt cannot be empty.",
    );

    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("runs Tirion and returns successful output", async () => {
    spawnMock.mockImplementation(() =>
      mockChild(successfulOutput(), 0),
    );

    const result = await runTirion("Read-only test", {
      executablePath: "tirion.exe",
      timeoutMs: 5000,
    });

    expect(result.ok).toBe(true);
    expect(result.result.status).toBe("completed");
    expect(result.result.text).toBe("DEVNIGHT_OK");
    expect(result.result.sessionId).toBe("test-session");

    expect(spawnMock).toHaveBeenCalledWith(
      "tirion.exe",
      expect.arrayContaining([
        "--prompt",
        "Read-only test",
        "--format",
        "jsonl",
      ]),
      expect.objectContaining({
        shell: false,
      }),
    );

    const args = spawnMock.mock.calls[0]?.[1] as string[];

    expect(args).toContain("--access");
    expect(args).toContain("workspace");
    expect(args).toContain("--shell-sandbox");
    expect(args).toContain("required");
    expect(args).toContain("--no-subagents");
    expect(args).toContain("--prompt-permission-mode");
    expect(args).toContain("fail-on-ask");
  });

  it("rejects a non-zero process exit", async () => {
    spawnMock.mockImplementation(() =>
      mockChild(successfulOutput(), 1),
    );

    const result = await runTirion("Test failure");

    expect(result.ok).toBe(false);
    expect(result.exitCode).toBe(1);
  });

  it("handles a process launch error", async () => {
      spawnMock.mockImplementation(() => {
        throw new Error("Executable not found");
      });

      const result = await runTirion("Test launch error");

      expect(result.ok).toBe(false);
      expect(result.processError).toBe("Executable not found");
      expect(result.result.status).toBe("failed");
    });

    it("handles an asynchronous process error", async () => {
      const child = new EventEmitter() as any;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = vi.fn();

      spawnMock.mockImplementation(() => child);

      queueMicrotask(() => {
        child.emit("error", new Error("Process failed"));
      });

      const result = await runTirion("Test process error");

      expect(result.ok).toBe(false);
      expect(result.processError).toBe("Process failed");
      expect(result.result.status).toBe("failed");
    });

    it("terminates a process that exceeds its timeout", async () => {
      const child = new EventEmitter() as any;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = vi.fn();

      spawnMock.mockImplementation(() => child);

      const result = await runTirion("Test timeout", {
        timeoutMs: 10,
        terminationGraceMs: 10,
      });

      expect(result.ok).toBe(false);
      expect(result.timedOut).toBe(true);
      expect(result.result.status).toBe("failed");
      expect(child.kill).toHaveBeenCalled();
    });

    it("does not pass SONAR_TOKEN to the child process", async () => {
      const originalToken = process.env.SONAR_TOKEN;
      process.env.SONAR_TOKEN = "test-secret-do-not-expose";

      spawnMock.mockImplementation(() =>
        mockChild(successfulOutput(), 0),
      );

      try {
        await runTirion("Environment isolation test");

        const spawnOptions = spawnMock.mock.calls[0]?.[2];

        expect(spawnOptions.env).not.toHaveProperty("SONAR_TOKEN");
        expect(spawnOptions.env).toHaveProperty("PATH");
      } finally {
        if (originalToken === undefined) {
          delete process.env.SONAR_TOKEN;
        } else {
          process.env.SONAR_TOKEN = originalToken;
        }
      }
    });
});
