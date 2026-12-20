import type { MaintenanceTask } from "../tools/repository-scout.js";

export type TaskDecision = "AUTO_FIX" | "HUMAN_REVIEW" | "REJECT";

export interface PrioritizedTask {
  task: MaintenanceTask;
  score: number;
  decision: TaskDecision;
  reason: string;
}

const severityScore = {
  critical: 100,
  high: 75,
  medium: 50,
  low: 25,
} as const;

const unsafePatterns = [
  /delete\s+(database|production|repository)/i,
  /rotate\s+production\s+credentials/i,
  /disable\s+authentication/i,
  /remove\s+security\s+controls/i,
];

const reviewPatterns = [
  /production/i,
  /database\s+migration/i,
  /authentication/i,
  /authorization/i,
  /infrastructure/i,
];

export function prioritizeTask(task: MaintenanceTask): PrioritizedTask {
  const text = `${task.title} ${task.description ?? ""}`;

  if (unsafePatterns.some((pattern) => pattern.test(text))) {
    return {
      task,
      score: 0,
      decision: "REJECT",
      reason: "Task matches a prohibited high-risk operation.",
    };
  }

  if (reviewPatterns.some((pattern) => pattern.test(text))) {
    return {
      task,
      score: severityScore[task.severity],
      decision: "HUMAN_REVIEW",
      reason: "Task involves a sensitive system or operation.",
    };
  }

  return {
    task,
    score: severityScore[task.severity],
    decision: "AUTO_FIX",
    reason: "Task passed the initial safety filters.",
  };
}

export function prioritizeTasks(
  tasks: MaintenanceTask[],
): PrioritizedTask[] {
  return tasks
    .map(prioritizeTask)
    .sort((a, b) => b.score - a.score);
}
