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
  /\b(?:deploy|modify|change|delete|access|configure|update)\b.{0,40}\b(?:production|infrastructure)\b/i,
  /\b(?:production|infrastructure)\s+(?:deployment|environment|database|configuration|resources?)\b/i,
  /database\s+migration/i,
  /authentication/i,
  /authorization/i,
];

export function prioritizeTask(task: MaintenanceTask): PrioritizedTask {
  const text = `${task.title} ${task.description ?? ""}`;

  const riskText = text.replace(
    /\bno\s+(?:production|infrastructure)(?:\s+or\s+(?:production|infrastructure))*\s+(?:changes?|modifications?|updates?|deployments?|access)\b/gi,
    "",
  );

  if (unsafePatterns.some((pattern) => pattern.test(text))) {
    return {
      task,
      score: 0,
      decision: "REJECT",
      reason: "Task matches a prohibited high-risk operation.",
    };
  }

  if (task.source === "ci") {
    return {
      task,
      score: severityScore[task.severity],
      decision: "HUMAN_REVIEW",
      reason: "CI failures require log diagnosis before code changes.",
    };
  }

  if (/\btypescript:S4036\b/i.test(task.description ?? "")) {
    return {
      task,
      score: severityScore[task.severity],
      decision: "HUMAN_REVIEW",
      reason: "PATH environment handling requires human review.",
    };
  }

  if (task.severity === "critical") {
    return {
      task,
      score: severityScore[task.severity],
      decision: "HUMAN_REVIEW",
      reason: "Critical-severity findings require human approval.",
    };
  }

  if (reviewPatterns.some((pattern) => pattern.test(riskText))) {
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
