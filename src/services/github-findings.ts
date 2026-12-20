import {
  GitHubClient,
  type GitHubClientOptions,
} from "./github-client.js";

import type {
  GitHubIssue,
  GitHubWorkflowRun,
} from "./github-client.js";

import type {
  RepositoryFinding,
  FindingSeverity,
} from "../tools/repository-scout.js";

function getSeverity(labels: string[]): FindingSeverity {
  const normalized = labels.map((label) => label.toLowerCase());

  if (
    normalized.some((label) =>
      ["critical", "priority:critical", "severity:critical"].includes(label),
    )
  ) {
    return "critical";
  }

  if (
    normalized.some((label) =>
      ["high", "priority:high", "severity:high"].includes(label),
    )
  ) {
    return "high";
  }

  if (
    normalized.some((label) =>
      ["medium", "priority:medium", "severity:medium"].includes(label),
    )
  ) {
    return "medium";
  }

  return "low";
}

export function mapGitHubIssues(
  issues: GitHubIssue[],
): RepositoryFinding[] {
  return issues.map((issue) => ({
    id: String(issue.number),
    source: "github",
    title: issue.title,
    description: issue.body ?? "",
    severity: getSeverity(
      issue.labels.map((label) => label.name),
    ),
    state: issue.state === "open" ? "open" : "closed",
    url: issue.html_url,
  }));
}

export function mapFailedWorkflowRuns(
  runs: GitHubWorkflowRun[],
): RepositoryFinding[] {
  return runs.map((run) => ({
    id: String(run.id),
    source: "ci",
    title: `Failed workflow: ${run.name}`,
    description: [
      `Workflow: ${run.display_title}`,
      `Branch: ${run.head_branch}`,
      `Conclusion: ${run.conclusion ?? "unknown"}`,
      `Created: ${run.created_at}`,
    ].join("\n"),
    severity: "high",
    state: "open",
    url: run.html_url,
  }));
}

export function mapGitHubFindings(
  issues: GitHubIssue[],
  failedRuns: GitHubWorkflowRun[],
): RepositoryFinding[] {
  return [
    ...mapGitHubIssues(issues),
    ...mapFailedWorkflowRuns(failedRuns),
  ];
}

export async function collectGitHubFindings(
  options: GitHubClientOptions,
): Promise<RepositoryFinding[]> {
  const client = new GitHubClient(options);

  const [issues, failedRuns] = await Promise.all([
    client.getOpenIssues(),
    client.getFailedWorkflowRuns(),
  ]);

  return mapGitHubFindings(issues, failedRuns);
}