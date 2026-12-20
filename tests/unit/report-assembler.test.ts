import { describe, expect, it } from "vitest";
import { createDevNightTools } from "../../src/workflows/devnight-tools.js";
import type { PrioritizedTask } from "../../src/agents/task-prioritizer.js";
import type { TaskSelection } from "../../src/agents/task-selector.js";
import type { QualityInspectorResult } from "../../src/agents/quality-inspector.js";

const config = {
  githubOwner: "test-owner",
  githubRepo: "test-repo",
  workspacePath: "C:\\devnight-test",
  scanIntervalMs: 300000,
};

function makeTask(
  id: string,
  decision: PrioritizedTask["decision"],
): PrioritizedTask {
  return {
    task: {
      id,
      taskId: `github:${id}`,
      source: "github",
      title: `Test task ${id}`,
      description: "Documentation-only change.",
      severity: "low",
      state: "open",
    },
    score: 25,
    decision,
    reason: `Test decision: ${decision}`,
  };
}

function makeQuality(
  status: "passed" | "failed",
): QualityInspectorResult {
  return {
    status,
    checks: [
      {
        name: "tests",
        command: "npm",
        args: ["test"],
        exitCode: status === "passed" ? 0 : 1,
        output: "Test result",
        status,
        durationMs: 100,
      },
    ],
    startedAt: "2026-12-20T10:00:00.000Z",
    completedAt: "2026-12-20T10:00:01.000Z",
  };
}

async function assemble(
  selection: TaskSelection,
  codingStatus: "completed" | "failed" | "skipped",
  qualityStatus: "passed" | "failed" | null,
) {
  const tools = createDevNightTools(config);

  const result = await tools.reportAssemblerTool.execute(
    {
      projectName: "DevNight Test",
      startedAt: "2026-12-20T10:00:00.000Z",
      recoveryEvents: [],
      selection,
      coding: {
        task: selection.selectedTask,
        status: codingStatus,
        summary: "Test coding result",
      },
      quality: {
        status: qualityStatus ?? "skipped",
        result: qualityStatus ? makeQuality(qualityStatus) : null,
      },
    } as never,
    undefined as never,
  );

  return result as unknown as {
    tasks: Array<{ task: PrioritizedTask; status: string }>;
    qualityChecks: QualityInspectorResult[];
    completedAt: string;
  };
}

describe("DevNight report assembler", () => {
  it("marks a task completed only after successful quality checks", async () => {
    const selected = makeTask("1", "AUTO_FIX");

    const result = await assemble(
      {
        selectedTask: selected,
        skippedTasks: [],
        reviewTasks: [],
        rejectedTasks: [],
      },
      "completed",
      "passed",
    );

    expect(result.tasks[0].status).toBe("completed");
    expect(result.qualityChecks).toHaveLength(1);
  });

  it("marks coding failures as failed", async () => {
    const selected = makeTask("2", "AUTO_FIX");

    const result = await assemble(
      {
        selectedTask: selected,
        skippedTasks: [],
        reviewTasks: [],
        rejectedTasks: [],
      },
      "failed",
      null,
    );

    expect(result.tasks[0].status).toBe("failed");
    expect(result.qualityChecks).toHaveLength(0);
  });

  it("marks quality failures as failed", async () => {
    const selected = makeTask("3", "AUTO_FIX");

    const result = await assemble(
      {
        selectedTask: selected,
        skippedTasks: [],
        reviewTasks: [],
        rejectedTasks: [],
      },
      "completed",
      "failed",
    );

    expect(result.tasks[0].status).toBe("failed");
    expect(result.qualityChecks[0].status).toBe("failed");
  });

  it("preserves skipped, review, and rejected task classifications", async () => {
    const result = await assemble(
      {
        selectedTask: null,
        skippedTasks: [makeTask("4", "AUTO_FIX")],
        reviewTasks: [makeTask("5", "HUMAN_REVIEW")],
        rejectedTasks: [makeTask("6", "REJECT")],
      },
      "skipped",
      null,
    );

    expect(result.tasks.map((task) => task.status)).toEqual([
      "skipped",
      "awaiting_approval",
      "rejected",
    ]);
  });

  it("records a real completion timestamp", async () => {
    const result = await assemble(
      {
        selectedTask: null,
        skippedTasks: [],
        reviewTasks: [],
        rejectedTasks: [],
      },
      "skipped",
      null,
    );

    expect(Number.isNaN(Date.parse(result.completedAt))).toBe(false);
  });
});