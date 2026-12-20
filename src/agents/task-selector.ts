import type { PrioritizedTask } from "./task-prioritizer.js";

export interface TaskSelection {
  selectedTask: PrioritizedTask | null;
  reviewTasks: PrioritizedTask[];
  rejectedTasks: PrioritizedTask[];
  skippedTasks: PrioritizedTask[];
}

export function selectMaintenanceTask(
  tasks: PrioritizedTask[],
): TaskSelection {
  const eligible = tasks
    .filter((task) => task.decision === "AUTO_FIX")
    .sort((a, b) => b.score - a.score);

  return {
    selectedTask: eligible[0] ?? null,
    reviewTasks: tasks.filter(
      (task) => task.decision === "HUMAN_REVIEW",
    ),
    rejectedTasks: tasks.filter(
      (task) => task.decision === "REJECT",
    ),
    skippedTasks: eligible.slice(1),
  };
}
