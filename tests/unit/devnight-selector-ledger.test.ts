import { afterEach, describe, expect, it } from "vitest";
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
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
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
});
