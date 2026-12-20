import { describe, expect, it } from "vitest";
import {
  mapGitHubIssues,
  mapFailedWorkflowRuns,
  mapGitHubFindings,
} from "../../src/services/github-findings.js";

import type {
  GitHubIssue,
  GitHubWorkflowRun,
} from "../../src/services/github-client.js";

const sampleIssues: GitHubIssue[] = [
  {
    number: 1,
    title: "Critical security issue",
    body: "Review this security problem.",
    state: "open",
    html_url: "https://github.com/example/repo/issues/1",
    labels: [{ name: "priority:critical" }],
  },
  {
    number: 2,
    title: "Improve documentation",
    body: null,
    state: "open",
    html_url: "https://github.com/example/repo/issues/2",
    labels: [],
  },
];

const sampleRuns: GitHubWorkflowRun[] = [
  {
    id: 101,
    name: "CI Pipeline",
    display_title: "Build project",
    status: "completed",
    conclusion: "failure",
    html_url: "https://github.com/example/repo/actions/runs/101",
    head_branch: "main",
    created_at: "2026-12-20T10:00:00Z",
  },
];

describe("GitHub Findings Mapper", () => {
  it("maps GitHub issues into repository findings", () => {
    const findings = mapGitHubIssues(sampleIssues);

    expect(findings).toHaveLength(2);
    expect(findings[0]).toMatchObject({
      id: "1",
      source: "github",
      title: "Critical security issue",
      severity: "critical",
      state: "open",
    });
  });

  it("uses low severity when an issue has no priority label", () => {
    const findings = mapGitHubIssues(sampleIssues);

    expect(findings[1].severity).toBe("low");
    expect(findings[1].description).toBe("");
  });

  it("maps failed workflow runs into CI findings", () => {
    const findings = mapFailedWorkflowRuns(sampleRuns);

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      id: "101",
      source: "ci",
      severity: "high",
      state: "open",
    });

    expect(findings[0].title).toContain("CI Pipeline");
    expect(findings[0].url).toContain("/actions/runs/101");
  });

  it("combines issues and workflow findings", () => {
    const findings = mapGitHubFindings(
      sampleIssues,
      sampleRuns,
    );

    expect(findings).toHaveLength(3);
    expect(findings.map((finding) => finding.source)).toEqual([
      "github",
      "github",
      "ci",
    ]);
  });

  it("preserves issue URLs and descriptions", () => {
    const findings = mapGitHubIssues(sampleIssues);

    expect(findings[0].url).toBe(
      "https://github.com/example/repo/issues/1",
    );
    expect(findings[0].description).toBe(
      "Review this security problem.",
    );
  });
});
