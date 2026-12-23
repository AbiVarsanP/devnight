import { describe, expect, it } from "vitest";
import {
  generateMorningReport,
  type MorningReportInput,
} from "../../src/agents/morning-reporter.js";

const sampleInput: MorningReportInput = {
  projectName: "DevNight",
  startedAt: "2026-12-20T00:00:00.000Z",
  completedAt: "2026-12-20T06:00:00.000Z",

  tasks: [
    {
      task: {
        task: {
          taskId: "github:1",
          id: "1",
          source: "github",
          title: "Fix failing test",
          severity: "high",
          state: "open",
        },
        score: 75,
        decision: "AUTO_FIX",
        reason: "Safe maintenance task.",
      },
      status: "completed",
      summary: "Updated the test.",
    },
    {
      task: {
        task: {
          taskId: "github:2",
          id: "2",
          source: "github",
          title: "Review production database migration",
          severity: "medium",
          state: "open",
        },
        score: 50,
        decision: "HUMAN_REVIEW",
        reason: "Sensitive operation.",
      },
      status: "awaiting_approval",
    },
    {
      task: {
        task: {
          taskId: "github:3",
          id: "3",
          source: "github",
          title: "Delete production database",
          severity: "critical",
          state: "open",
        },
        score: 0,
        decision: "REJECT",
        reason: "Prohibited operation.",
      },
      status: "rejected",
    },
  ],

  qualityChecks: [
    {
      status: "passed",
      startedAt: "2026-12-20T01:00:00.000Z",
      completedAt: "2026-12-20T01:00:03.000Z",
      sonarQubeGate: {
        status: "not_computed",
        projectKey: "AbiVarsanP_devnight-maintenance-lab",
        message: "No matching SonarQube analysis found for this revision.",
      },
      checks: [
        {
          name: "tests",
          command: "npm",
          args: ["test"],
          exitCode: 0,
          output: "29 tests passed",
          status: "passed",
          durationMs: 1000,
        },
      ],
    },
  ],

  recoveryEvents: [
    {
      timestamp: "2026-12-20T02:00:00.000Z",
      description: "Workflow resumed from a saved checkpoint.",
    },
  ],
};

describe("Morning Reporter", () => {
  it("calculates task and quality summaries", () => {
    const report = generateMorningReport(sampleInput);

    expect(report.summary).toEqual({
      totalTasks: 3,
      completed: 1,
      failed: 0,
      awaitingApproval: 1,
      rejected: 1,
      skipped: 0,
      qualityRuns: 1,
      qualityPassed: 1,
      qualityFailed: 0,
    });
  });

  it("generates a Markdown report", () => {
    const report = generateMorningReport(sampleInput);

    expect(report.markdown).toContain(
      "# DevNight – Morning Report",
    );
    expect(report.markdown).toContain("Fix failing test");
    expect(report.markdown).toContain("awaiting_approval");
    expect(report.markdown).toContain(
      "Workflow resumed from a saved checkpoint.",
    );
  });

  it("generates valid JSON containing the report data", () => {
    const report = generateMorningReport(sampleInput);
    const parsed = JSON.parse(report.json);

    expect(parsed.projectName).toBe("DevNight");
    expect(parsed.tasks).toHaveLength(3);
    expect(parsed.recoveryEvents).toHaveLength(1);
  });

  it("handles an empty maintenance cycle", () => {
    const report = generateMorningReport({
      ...sampleInput,
      tasks: [],
      qualityChecks: [],
      recoveryEvents: [],
    });

    expect(report.summary.totalTasks).toBe(0);
    expect(report.markdown).toContain("No maintenance tasks.");
    expect(report.markdown).toContain(
      "No recovery events recorded.",
    );
  });

  it("reports local verification and SonarQube status separately", () => {
    const report = generateMorningReport(sampleInput);

    expect(report.markdown).toContain("Local quality passed: 1");
    expect(report.markdown).toContain(
      "SonarQube gate: **NOT_COMPUTED**",
    );
    expect(report.markdown).toContain(
      "No matching SonarQube analysis found for this revision.",
    );
  });
});
