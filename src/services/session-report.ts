import type { TaskLedgerEntry } from "../storage/task-ledger.js";

export interface SessionEvent {
  event: string;
  sessionId: string;
  timestamp: string;
  [key: string]: unknown;
}

export interface SessionReportInput {
  sessionId: string;
  repository: string;
  startedAt: string;
  completedAt: string;
  reason: string;
  events: SessionEvent[];
  tasks: TaskLedgerEntry[];
}

export function generateSessionReport(input: SessionReportInput) {
  const counts = {
    total: input.tasks.length,
    completed: 0,
    failed: 0,
    awaitingApproval: 0,
    rejected: 0,
    interrupted: 0,
    pending: 0,
    inProgress: 0,
  };

  for (const task of input.tasks) {
    switch (task.status) {
      case "completed":
        counts.completed++;
        break;
      case "failed":
        counts.failed++;
        break;
      case "awaiting_approval":
        counts.awaitingApproval++;
        break;
      case "rejected":
        counts.rejected++;
        break;
      case "interrupted":
        counts.interrupted++;
        break;
      case "pending":
        counts.pending++;
        break;
      case "in_progress":
        counts.inProgress++;
        break;
    }
  }

  const cyclesStarted = input.events.filter(
    (event) => event.event === "cycle_started",
  ).length;

  const cyclesCompleted = input.events.filter(
    (event) => event.event === "cycle_completed",
  ).length;

  const cyclesFailed = input.events.filter(
    (event) => event.event === "cycle_failed",
  ).length;

  const summary = {
    ...counts,
    cyclesStarted,
    cyclesCompleted,
    cyclesFailed,
  };

  const markdown = [
    `# DevNight Morning Report`,
    "",
    `- Repository: ${input.repository}`,
    `- Session ID: ${input.sessionId}`,
    `- Started: ${input.startedAt}`,
    `- Completed: ${input.completedAt}`,
    `- Reason: ${input.reason}`,
    "",
    "## Session Summary",
    `- Cycles started: ${cyclesStarted}`,
    `- Cycles completed: ${cyclesCompleted}`,
    `- Cycles failed: ${cyclesFailed}`,
    "",
    "## Task Summary",
    `- Tasks updated during this session: ${counts.total}`,
    `- Completed: ${counts.completed}`,
    `- Failed: ${counts.failed}`,
    `- Awaiting approval: ${counts.awaitingApproval}`,
    `- Rejected: ${counts.rejected}`,
    `- Interrupted: ${counts.interrupted}`,
    `- Pending: ${counts.pending}`,
    `- In progress: ${counts.inProgress}`,
    "",
    "## Task Details",
    ...(input.tasks.length
      ? input.tasks.map((task) =>
          [
            `### ${task.taskId}`,
            `- Status: **${task.status}**`,
            `- Attempts: ${task.attempts}`,
            `- Updated: ${task.updatedAt}`,
            task.summary ? `- Result: ${task.summary}` : "",
          ].filter(Boolean).join("\n"),
        )
      : ["No tasks were updated during this session."]),
    "",
    "## Session Events",
    ...input.events.map(
      (event) => `- ${event.timestamp}: ${event.event}`,
    ),
    "",
    "Generated automatically by DevNight.",
  ].join("\n");

  const json = JSON.stringify(
    { ...input, summary },
    null,
    2,
  );

  return { summary, markdown, json };
}
