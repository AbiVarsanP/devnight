import { describe, expect, it } from "vitest";
import {
  prioritizeTask,
  prioritizeTasks,
} from "../../src/agents/task-prioritizer.js";
import type { MaintenanceTask } from "../../src/tools/repository-scout.js";

function createTask(
  title: string,
  severity: MaintenanceTask["severity"] = "medium",
): MaintenanceTask {
  return {
    taskId: `github:${title}`,
    id: title,
    source: "github",
    title,
    severity,
    state: "open",
  };
}

describe("Task Prioritizer", () => {
  it("allows safe maintenance tasks", () => {
    expect(prioritizeTask(createTask("Update README")).decision)
      .toBe("AUTO_FIX");
  });

  it("sends sensitive tasks for human review", () => {
    expect(prioritizeTask(createTask("Review production configuration")).decision)
      .toBe("HUMAN_REVIEW");
  });

  it("rejects prohibited operations", () => {
    expect(prioritizeTask(createTask("Delete production database")).decision)
      .toBe("REJECT");
  });

  it("prioritizes higher severity tasks", () => {
    const tasks = prioritizeTasks([
      createTask("Low issue", "low"),
      createTask("Critical issue", "critical"),
      createTask("High issue", "high"),
    ]);

    expect(tasks.map((item) => item.task.severity))
      .toEqual(["critical", "high", "low"]);
  });

  it("sends CI failures for human review", () => {
    const task = {
      ...createTask("Failed workflow"),
      source: "ci" as const,
    };

    expect(prioritizeTask(task).decision).toBe("HUMAN_REVIEW");
  });

  it("sends SonarQube PATH security findings for human review", () => {
    const task = {
      ...createTask("Restrict PATH environment variable"),
      source: "sonarqube" as const,
      description: "Rule: typescript:S4036",
    };

    expect(prioritizeTask(task).decision).toBe("HUMAN_REVIEW");
  });
});
