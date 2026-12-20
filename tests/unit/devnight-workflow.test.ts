import { describe, expect, it } from "vitest";
import { createDevNightWorkflow } from "../../src/workflows/devnight-workflow.js";

const config = {
  githubOwner: "test-owner",
  githubRepo: "test-repo",
  workspacePath: "C:\\devnight-test",
  scanIntervalMs: 300000,
};

describe("DevNight workflow", () => {
  it("creates the expected maintenance workflow", () => {
    const workflow = createDevNightWorkflow(config);

    expect(workflow.workflow.id).toBe("devnight-maintenance");

    const nodeIds = workflow.workflow.nodes.map(
      (node) => node.id,
    );

    expect(nodeIds).toContain("scout");
    expect(nodeIds).toContain("prioritize");
    expect(nodeIds).toContain("select");
    expect(nodeIds).toContain("code");
    expect(nodeIds).toContain("quality");
    expect(nodeIds).toContain("assemble");
    expect(nodeIds).toContain("report");

    expect(workflow.tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        "devnight_repository_scout",
        "devnight_task_prioritizer",
        "devnight_task_selector",
        "devnight_coding_agent",
        "devnight_quality_inspector",
        "devnight_report_assembler",
        "devnight_morning_reporter",
      ]),
    );
  });

  it("connects workflow steps sequentially", () => {
    const workflow = createDevNightWorkflow(config);

    expect(workflow.workflow.edges).toHaveLength(8);
  });
});