import { describe, expect, it, vi } from "vitest";
import { createDevNightTools } from "../../src/workflows/devnight-tools.js";
import type { TaskLedger } from "../../src/storage/task-ledger.js";

describe("DevNight coding failure handling", () => {
  it("finalizes a failed coding task exactly once in the quality step", async () => {
    const markFinished = vi.fn().mockResolvedValue(undefined);

    const ledger = {
      markFinished,
    } as unknown as TaskLedger;

    const config = {
      githubOwner: "test-owner",
      githubRepo: "test-repo",
      workspacePath: "C:\\devnight-test",
      scanIntervalMs: 300000,
    };

    const tools = createDevNightTools(config, ledger);

    const coding = {
      task: {
        task: {
          id: "1",
          taskId: "github:1",
          source: "github",
          title: "Improve README documentation",
          severity: "low",
          state: "open",
        },
        score: 25,
        decision: "AUTO_FIX",
        reason: "Safe documentation task.",
      },
      status: "failed",
      summary: "Simulated Tirion execution failure.",
    };

    const result = await tools.qualityTool.execute(
      { coding } as never,
      {} as never,
    );

    expect(markFinished).toHaveBeenCalledTimes(1);
    expect(markFinished).toHaveBeenCalledWith(
      "github:1",
      "failed",
      "Simulated Tirion execution failure.",
    );

    expect(result.status).toBe("skipped");
  });
});
