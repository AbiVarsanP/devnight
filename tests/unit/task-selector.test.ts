import { describe, expect, it } from "vitest";
import {
  selectMaintenanceTask,
} from "../../src/agents/task-selector.js";
import type { PrioritizedTask } from "../../src/agents/task-prioritizer.js";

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

describe("Task Selector", () => {
  it("selects the highest-scoring AUTO_FIX task", () => {
    const result = selectMaintenanceTask([
      task("low", "AUTO_FIX", 25),
      task("high", "AUTO_FIX", 75),
    ]);

    expect(result.selectedTask?.task.taskId).toBe("high");
    expect(result.skippedTasks).toHaveLength(1);
  });

  it("keeps review and rejected tasks separate", () => {
    const result = selectMaintenanceTask([
      task("review", "HUMAN_REVIEW", 50),
      task("reject", "REJECT", 0),
    ]);

    expect(result.selectedTask).toBeNull();
    expect(result.reviewTasks).toHaveLength(1);
    expect(result.rejectedTasks).toHaveLength(1);
  });

  it("does not select a task when no tasks exist", () => {
    const result = selectMaintenanceTask([]);

    expect(result.selectedTask).toBeNull();
    expect(result.skippedTasks).toHaveLength(0);
  });
});
