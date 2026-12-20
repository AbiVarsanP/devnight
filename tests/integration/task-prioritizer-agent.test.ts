import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/env.js";
import { discoverAndPrioritize } from "../../src/agents/task-prioritizer-agent.js";

describe("Live Task Prioritizer Agent", () => {
  it("discovers and prioritizes real GitHub issues", async () => {
    process.env.DEVNIGHT_GITHUB_OWNER = "AbiVarsanP";
    process.env.DEVNIGHT_GITHUB_REPO = "devnight-playground";
    process.env.DEVNIGHT_WORKSPACE =
      "C:\\Users\\ABIVARSAN\\Hash\\Projects\\devnight-playground";

    const tasks = await discoverAndPrioritize(loadConfig());

    console.log("Prioritized tasks:", tasks);

    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({
      decision: "AUTO_FIX",
      score: 25,
      task: {
        taskId: "github:1",
        title: "Improve README project documentation",
      },
    });
  }, 30_000);
});