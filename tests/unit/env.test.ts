import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config/env.js";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("DevNight configuration", () => {
  it("loads required GitHub and workspace settings", () => {
    process.env.DEVNIGHT_GITHUB_OWNER = "AbiVarsanP";
    process.env.DEVNIGHT_GITHUB_REPO = "devnight-playground";
    process.env.DEVNIGHT_WORKSPACE = "C:\\devnight-playground";
    delete process.env.DEVNIGHT_GITHUB_TOKEN;
    delete process.env.DEVNIGHT_SCAN_INTERVAL_MS;

    expect(loadConfig()).toEqual({
      githubOwner: "AbiVarsanP",
      githubRepo: "devnight-playground",
      githubToken: undefined,
      workspacePath: "C:\\devnight-playground",
      scanIntervalMs: 300_000,
    });
  });

  it("accepts a custom scan interval", () => {
    process.env.DEVNIGHT_GITHUB_OWNER = "AbiVarsanP";
    process.env.DEVNIGHT_GITHUB_REPO = "devnight-playground";
    process.env.DEVNIGHT_WORKSPACE = "C:\\devnight-playground";
    process.env.DEVNIGHT_SCAN_INTERVAL_MS = "120000";

    expect(loadConfig().scanIntervalMs).toBe(120_000);
  });

  it("rejects missing required settings", () => {
    delete process.env.DEVNIGHT_GITHUB_OWNER;

    expect(() => loadConfig()).toThrow(
      "Missing required environment variable: DEVNIGHT_GITHUB_OWNER",
    );
  });

  it("rejects scan intervals below one minute", () => {
    process.env.DEVNIGHT_GITHUB_OWNER = "AbiVarsanP";
    process.env.DEVNIGHT_GITHUB_REPO = "devnight-playground";
    process.env.DEVNIGHT_WORKSPACE = "C:\\devnight-playground";
    process.env.DEVNIGHT_SCAN_INTERVAL_MS = "30000";

    expect(() => loadConfig()).toThrow(
      "Scan interval must be at least 60000 milliseconds.",
    );
  });

  it("loads an optional GitHub token", () => {
    process.env.DEVNIGHT_GITHUB_OWNER = "AbiVarsanP";
    process.env.DEVNIGHT_GITHUB_REPO = "devnight-playground";
    process.env.DEVNIGHT_WORKSPACE = "C:\\devnight-playground";
    process.env.DEVNIGHT_GITHUB_TOKEN = "test-github-token";

    expect(loadConfig().githubToken).toBe("test-github-token");
  });
});
