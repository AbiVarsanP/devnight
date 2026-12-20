export type FindingSource = "github" | "ci" | "sonarqube";
export type FindingSeverity = "critical" | "high" | "medium" | "low";

export interface RepositoryFinding {
  id: string;
  source: FindingSource;
  title: string;
  description?: string;
  severity: FindingSeverity;
  state: "open" | "closed";
  url?: string;
}

export interface MaintenanceTask extends RepositoryFinding {
  taskId: string;
}

const severityOrder: Record<FindingSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

export function normalizeFindings(
  findings: RepositoryFinding[],
): MaintenanceTask[] {
  const uniqueTasks = new Map<string, MaintenanceTask>();

  for (const finding of findings) {
    if (finding.state !== "open") continue;

    const taskId = `${finding.source}:${finding.id}`;

    if (uniqueTasks.has(taskId)) continue;

    uniqueTasks.set(taskId, {
      ...finding,
      taskId,
    });
  }

  return [...uniqueTasks.values()].sort(
    (a, b) => severityOrder[a.severity] - severityOrder[b.severity],
  );
}
