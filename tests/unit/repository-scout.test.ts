import { describe, expect, it } from "vitest";
import {
  normalizeFindings,
  type RepositoryFinding,
} from "../../src/tools/repository-scout.js";

describe("Repository Scout", () => {
  it("removes closed findings", () => {
    const findings: RepositoryFinding[] = [
      {
        id: "1",
        source: "github",
        title: "Open issue",
        severity: "high",
        state: "open",
      },
      {
        id: "2",
        source: "github",
        title: "Closed issue",
        severity: "low",
        state: "closed",
      },
    ];

    expect(normalizeFindings(findings)).toHaveLength(1);
  });

  it("removes duplicate findings", () => {
    const finding: RepositoryFinding = {
      id: "42",
      source: "sonarqube",
      title: "Security issue",
      severity: "critical",
      state: "open",
    };

    expect(normalizeFindings([finding, finding])).toHaveLength(1);
  });

  it("sorts tasks by severity", () => {
    const findings: RepositoryFinding[] = [
      {
        id: "1",
        source: "github",
        title: "Minor issue",
        severity: "low",
        state: "open",
      },
      {
        id: "2",
        source: "sonarqube",
        title: "Critical vulnerability",
        severity: "critical",
        state: "open",
      },
      {
        id: "3",
        source: "ci",
        title: "Build failure",
        severity: "high",
        state: "open",
      },
    ];

    const tasks = normalizeFindings(findings);

    expect(tasks.map((task) => task.severity)).toEqual([
      "critical",
      "high",
      "low",
    ]);
  });
});
