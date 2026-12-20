import { describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/env.js";
import { scanRepository } from "../../src/agents/repository-scout-agent.js";

describe("GitHub Repository Scout integration", () => {
  it("scans the configured GitHub repository", async () => {
    process.env.DEVNIGHT_GITHUB_OWNER = "AbiVarsanP";
    process.env.DEVNIGHT_GITHUB_REPO = "devnight-playground";
    process.env.DEVNIGHT_WORKSPACE =
      "C:\\Users\\ABIVARSAN\\Hash\\Projects\\devnight-playground";

    const config = loadConfig();
    const tasks = await scanRepository(config);

    expect(Array.isArray(tasks)).toBe(true);

    console.log("Live repository:", config.githubOwner + "/" + config.githubRepo);
    console.log("Maintenance tasks discovered:", tasks.length);
    console.log(tasks);
  }, 30_000);
});