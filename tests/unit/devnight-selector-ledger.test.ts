import { afterEach, describe, expect, it, vi } from "vitest";

const { executeCodingTaskMock, inspectQualityMock } = vi.hoisted(() => ({
  executeCodingTaskMock: vi.fn(),
  inspectQualityMock: vi.fn(),
}));

vi.mock("../../src/agents/coding-agent.js", () => ({
  executeCodingTask: executeCodingTaskMock,
}));

vi.mock("../../src/agents/quality-inspector.js", () => ({
  inspectQuality: inspectQualityMock,
}));

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createDevNightTools } from "../../src/workflows/devnight-tools.js";
import { TaskLedger } from "../../src/storage/task-ledger.js";
import type { PrioritizedTask } from "../../src/agents/task-prioritizer.js";
import type { DevNightConfig } from "../../src/config/env.js";

const directories: string[] = [];

async function createLedger() {
  const directory = await mkdtemp(join(tmpdir(), "devnight-selector-"));
  directories.push(directory);

  const ledger = new TaskLedger(join(directory, "ledger.json"));
  await ledger.initialize();

  return ledger;
}

function task(
  taskId: string,
  decision: PrioritizedTask["decision"],
  score: number,
): PrioritizedTask {
  return {
    task: {
      taskId,
      id: taskId,
      source: "github",
      title: taskId,
      severity: "medium",
      state: "open",
    },
    decision,
    score,
    reason: "Test task",
  };
}

const config = {
  githubOwner: "test-owner",
  githubRepo: "test-repo",
  workspacePath: tmpdir(),
  scanIntervalMs: 60_000,
} as DevNightConfig;

afterEach(async () => {
  executeCodingTaskMock.mockReset();
  inspectQualityMock.mockReset();
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("DevNight selector with task ledger", () => {
  it("does not select a completed task on a later scan", async () => {
    const ledger = await createLedger();
    const tools = createDevNightTools(config, ledger);

    await ledger.recordSeen("github:1");
    await ledger.markStarted("github:1");
    await ledger.markFinished("github:1", "completed", "Already fixed.");

    await ledger.recordSeen("github:2");

    const result = await tools.selectorTool.execute(
      {
        tasks: [
          task("github:1", "AUTO_FIX", 100),
          task("github:2", "AUTO_FIX", 50),
        ],
      },
      undefined as never,
    );

    const selection = result.selection as {
      selectedTask: PrioritizedTask | null;
    };

    expect(selection.selectedTask?.task.taskId).toBe("github:2");
    expect(ledger.isEligible("github:1")).toBe(false);
    expect(ledger.isEligible("github:2")).toBe(true);
  });

  it("classifies review and rejected tasks without selecting them", async () => {
    const ledger = await createLedger();
    const tools = createDevNightTools(config, ledger);

    await ledger.recordSeen("github:3");
    await ledger.recordSeen("github:4");

    const result = await tools.selectorTool.execute(
      {
        tasks: [
          task("github:3", "HUMAN_REVIEW", 50),
          task("github:4", "REJECT", 0),
        ],
      },
      undefined as never,
    );

    const selection = result.selection as {
      selectedTask: PrioritizedTask | null;
    };

    expect(selection.selectedTask).toBeNull();
    expect(ledger.getEntry("github:3")?.status).toBe("awaiting_approval");
    expect(ledger.getEntry("github:4")?.status).toBe("rejected");
  });

  it("allows six Tirion model requests for an approved coding task", async () => {
    executeCodingTaskMock.mockResolvedValue({
      result: {
        status: "completed",
        text: "Task implemented.",
        warnings: [],
      },
      exitCode: 0,
      stderr: "",
      timedOut: false,
      ok: true,
    });

    const tools = createDevNightTools(config);
    const selectedTask = task("github:42", "AUTO_FIX", 50);

    await tools.codingTool.execute(
      {
        selection: { selectedTask },
      },
      undefined as never,
    );

    expect(executeCodingTaskMock).toHaveBeenCalledWith(
      selectedTask,
      expect.objectContaining({
        maxModelRequests: 6,
        timeoutMs: 300_000,
        workspacePath: config.workspacePath,
      }),
    );
  });

  it.each(["failed", "not_computed", "error"])(
    "requires approval when SonarQube status is %s",
    async (sonarStatus) => {
      const ledger = await createLedger();
      const tools = createDevNightTools(config, ledger);
      const selectedTask = task("github:50", "AUTO_FIX", 50);

      await ledger.recordSeen("github:50");
      await ledger.markStarted("github:50");

      inspectQualityMock.mockResolvedValue({
        status: "passed",
        checks: [],
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        sonarQubeGate: {
          status: sonarStatus,
          message: "SonarQube requires review.",
        },
      });

      await tools.qualityTool.execute(
        {
          coding: {
            task: selectedTask,
            status: "completed",
            summary: "Task implemented.",
          },
        },
        undefined as never,
      );

      expect(ledger.getEntry("github:50")?.status).toBe("awaiting_approval");
    },
  );

  it.each(["passed", "not_configured", "not_applicable"])(
    "completes the task when SonarQube status is %s",
    async (sonarStatus) => {
      const ledger = await createLedger();
      const tools = createDevNightTools(config, ledger);
      const selectedTask = task("github:51", "AUTO_FIX", 50);

      await ledger.recordSeen("github:51");
      await ledger.markStarted("github:51");

      inspectQualityMock.mockResolvedValue({
        status: "passed",
        checks: [],
        startedAt: new Date().toISOString(),
        completedAt: new Date().toISOString(),
        sonarQubeGate: {
          status: sonarStatus,
          message: "SonarQube status recorded.",
        },
      });

      await tools.qualityTool.execute(
        {
          coding: {
            task: selectedTask,
            status: "completed",
            summary: "Task implemented.",
          },
        },
        undefined as never,
      );

      expect(ledger.getEntry("github:51")?.status).toBe("completed");
    },
  );
});
