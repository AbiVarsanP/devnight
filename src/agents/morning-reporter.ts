import type { PrioritizedTask } from "./task-prioritizer.js";
import type { QualityInspectorResult } from "./quality-inspector.js";

export interface TaskReport {
  task: PrioritizedTask;
  status:
  | "completed"
  | "failed"
  | "awaiting_approval"
  | "rejected"
  | "skipped";
  summary?: string;
}

export interface RecoveryEvent {
  timestamp: string;
  description: string;
}

export interface MorningReportInput {
  projectName: string;
  startedAt: string;
  completedAt: string;
  tasks: TaskReport[];
  qualityChecks: QualityInspectorResult[];
  recoveryEvents: RecoveryEvent[];
}

export interface MorningReport {
  summary: {
    totalTasks: number;
    completed: number;
    failed: number;
    awaitingApproval: number;
    rejected: number;
    skipped: number;
    qualityRuns: number;
    qualityPassed: number;
    qualityFailed: number;
  };
  markdown: string;
  json: string;
}

export function generateMorningReport(
  input: MorningReportInput,
): MorningReport {
  const completed = input.tasks.filter(
    (task) => task.status === "completed",
  ).length;

  const failed = input.tasks.filter(
    (task) => task.status === "failed",
  ).length;

  const awaitingApproval = input.tasks.filter(
    (task) => task.status === "awaiting_approval",
  ).length;

  const rejected = input.tasks.filter(
    (task) => task.status === "rejected",
  ).length;

  const skipped = input.tasks.filter(
    (task) => task.status === "skipped",
  ).length;

  const qualityPassed = input.qualityChecks.filter(
    (check) => check.status === "passed",
  ).length;

  const qualityFailed = input.qualityChecks.filter(
    (check) => check.status === "failed",
  ).length;

  const summary = {
    totalTasks: input.tasks.length,
    completed,
    failed,
    awaitingApproval,
    rejected,
    skipped,
    qualityRuns: input.qualityChecks.length,
    qualityPassed,
    qualityFailed,
  };

  const taskLines = input.tasks.map((item) => {
    const title = item.task.task.title;
    const decision = item.task.decision;

    return [
      `### ${title}`,
      `- Status: **${item.status}**`,
      `- Priority: ${item.task.score}`,
      `- Decision: ${decision}`,
      `- Reason: ${item.task.reason}`,
      item.summary ? `- Result: ${item.summary}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  });

  const qualityLines = input.qualityChecks.flatMap((run, index) => [
    `### Quality run ${index + 1}: LOCAL ${run.status.toUpperCase()}`,
    `- Started: ${run.startedAt}`,
    `- Completed: ${run.completedAt}`,
    ...run.checks.map(
      (check) =>
        `- ${check.name}: **${check.status.toUpperCase()}** (${check.durationMs} ms)`,
    ),
    `- SonarQube gate: **${run.sonarQubeGate.status.toUpperCase()}**`,
    `- SonarQube details: ${run.sonarQubeGate.message}`,
    ...(run.sonarQubeGate.branch
      ? [`- SonarQube branch: ${run.sonarQubeGate.branch}`]
      : []),
    ...(run.sonarQubeGate.revision
      ? [`- SonarQube revision: ${run.sonarQubeGate.revision}`]
      : []),
    ...(run.sonarQubeGate.analysisId
      ? [`- SonarQube analysis: ${run.sonarQubeGate.analysisId}`]
      : []),
  ]);

  const recoveryLines = input.recoveryEvents.map(
    (event) => `- ${event.timestamp}: ${event.description}`,
  );

  const markdown = [
    `# ${input.projectName} – Morning Report`,
    "",
    `- Started: ${input.startedAt}`,
    `- Completed: ${input.completedAt}`,
    "",
    "## Summary",
    `- Tasks discovered: ${summary.totalTasks}`,
    `- Completed: ${completed}`,
    `- Failed: ${failed}`,
    `- Awaiting approval: ${awaitingApproval}`,
    `- Rejected: ${rejected}`,
    `- Skipped: ${skipped}`,
    `- Local quality runs: ${summary.qualityRuns}`,
    `- Local quality passed: ${qualityPassed}`,
    `- Local quality failed: ${qualityFailed}`,
    "",
    "## Maintenance Tasks",
    taskLines.length ? taskLines.join("\n\n") : "No maintenance tasks.",
    "",
    "## Quality Checks",
    qualityLines.length ? qualityLines.join("\n") : "No quality checks recorded.",
    "",
    "## Recovery Events",
    recoveryLines.length ? recoveryLines.join("\n") : "No recovery events recorded.",
    "",
    "## Human Review",
    awaitingApproval
      ? `${awaitingApproval} task(s) require human approval before changes can be accepted.`
      : "No tasks are awaiting approval.",
    "",
    "Generated automatically by DevNight.",
  ].join("\n");

  const json = JSON.stringify(
    {
      projectName: input.projectName,
      startedAt: input.startedAt,
      completedAt: input.completedAt,
      summary,
      tasks: input.tasks,
      qualityChecks: input.qualityChecks,
      recoveryEvents: input.recoveryEvents,
    },
    null,
    2,
  );

  return {
    summary,
    markdown,
    json,
  };
}