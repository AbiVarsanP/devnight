import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { spawnMock, sonarGateMock } = vi.hoisted(() => ({
  spawnMock: vi.fn(),
  sonarGateMock: vi.fn(),
}));

vi.mock("node:child_process", () => ({
  spawn: spawnMock,
}));

vi.mock("../../src/services/sonarqube-quality-gate.js", () => ({
  checkSonarQubeQualityGate: sonarGateMock,
}));

import { inspectQuality } from "../../src/agents/quality-inspector.js";

function mockProcess(exitCode = 0, output = "Check completed") {
  const child = new EventEmitter() as EventEmitter & {
    stdout: PassThrough;
    stderr: PassThrough;
    kill: ReturnType<typeof vi.fn>;
  };

  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = vi.fn();

  spawnMock.mockImplementationOnce(() => {
    queueMicrotask(() => {
      child.stdout.write(output);
      child.stdout.end();
      child.stderr.end();
      child.emit("close", exitCode);
    });

    return child;
  });

  return child;
}

describe("Quality Inspector", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    sonarGateMock.mockImplementation(async (options) => {
      if (
        !options.branch ||
        !options.revision ||
        options.workingTreeClean !== true
      ) {
        return {
          status: "not_computed",
          projectKey: options.projectKey,
          message:
            "Git analysis context is incomplete or working tree is dirty.",
        };
      }

      return {
        status: "passed",
        projectKey: options.projectKey,
        message: "SonarQube Quality Gate passed.",
      };
    });
  });

  it("runs local checks and verifies the exact SonarQube analysis", async () => {
    mockProcess();
    mockProcess();
    mockProcess();

    mockProcess(0, "feature/test");
    mockProcess(0, "abc123");
    mockProcess(0, "");

    const result = await inspectQuality({
      workspacePath: process.cwd(),
      sonarProjectKey: "test-project",
    });

    expect(result.status).toBe("passed");
    expect(result.sonarQubeGate.status).toBe("passed");

    expect(sonarGateMock).toHaveBeenCalledWith({
      projectKey: "test-project",
      branch: "feature/test",
      revision: "abc123",
      workingTreeClean: true,
    });

    expect(result.checks).toHaveLength(3);
    expect(result.checks.every((check) => check.status === "passed")).toBe(
      true,
    );
    expect(spawnMock).toHaveBeenCalledTimes(6);
  });

  it("stops when a quality check fails", async () => {
    mockProcess(1, "Tests failed");

    const result = await inspectQuality({
      workspacePath: process.cwd(),
      sonarProjectKey: "test-project",
    });

    expect(result.status).toBe("failed");
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0].status).toBe("failed");
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a relative workspace path", async () => {
    await expect(
      inspectQuality({ workspacePath: "relative/path" }),
    ).rejects.toThrow(/absolute/i);

    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("rejects an empty workspace path", async () => {
    await expect(inspectQuality({ workspacePath: " " })).rejects.toThrow();

    expect(spawnMock).not.toHaveBeenCalled();
  });

  it("validates README and runs git diff check for documentation-only repositories", async () => {
    const workspacePath = mkdtempSync(join(tmpdir(), "devnight-docs-"));

    try {
      writeFileSync(
        join(workspacePath, "README.md"),
        "# Example Project\n\nDocumentation.",
      );

      mockProcess();

      const result = await inspectQuality({ workspacePath });

      expect(result.status).toBe("passed");
      expect(result.checks.map((check) => check.name)).toEqual([
        "README validation",
        "git whitespace",
      ]);
      expect(spawnMock).toHaveBeenCalledTimes(1);
      expect(spawnMock).toHaveBeenCalledWith(
        "git",
        ["diff", "--check"],
        expect.objectContaining({ cwd: workspacePath }),
      );
    } finally {
      rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("fails documentation quality checks when README is missing", async () => {
    const workspacePath = mkdtempSync(join(tmpdir(), "devnight-docs-"));

    try {
      const result = await inspectQuality({ workspacePath });

      expect(result.status).toBe("failed");
      expect(result.checks[0].name).toBe("README validation");
      expect(result.checks[0].status).toBe("failed");
      expect(spawnMock).not.toHaveBeenCalled();
    } finally {
      rmSync(workspacePath, { recursive: true, force: true });
    }
  });

  it("skips SonarQube when local quality checks fail", async () => {
    mockProcess(1, "Tests failed");

    const result = await inspectQuality({
      workspacePath: process.cwd(),
      sonarProjectKey: "test-project",
    });

    expect(result.status).toBe("failed");
    expect(result.sonarQubeGate.status).toBe("not_computed");
    expect(sonarGateMock).not.toHaveBeenCalled();
    expect(spawnMock).toHaveBeenCalledTimes(1);
  });

  it("keeps local verification separate from SonarQube on a dirty working tree", async () => {
    mockProcess();
    mockProcess();
    mockProcess();

    mockProcess(0, "feature/test");
    mockProcess(0, "abc123");
    mockProcess(0, " M src/index.ts");

    const result = await inspectQuality({
      workspacePath: process.cwd(),
      sonarProjectKey: "test-project",
    });

    expect(result.status).toBe("passed");
    expect(result.sonarQubeGate.status).toBe("not_computed");
    expect(sonarGateMock).toHaveBeenCalledWith(
      expect.objectContaining({ workingTreeClean: false }),
    );
  });

  it("does not certify when the Git branch is unavailable", async () => {
    mockProcess();
    mockProcess();
    mockProcess();

    mockProcess(0, "");
    mockProcess(0, "abc123");
    mockProcess(0, "");

    const result = await inspectQuality({
      workspacePath: process.cwd(),
      sonarProjectKey: "test-project",
    });

    expect(result.status).toBe("passed");
    expect(result.sonarQubeGate.status).toBe("not_computed");
    expect(sonarGateMock).toHaveBeenCalledWith(
      expect.objectContaining({ branch: undefined }),
    );
  });

  it("does not certify when the Git revision is unavailable", async () => {
    mockProcess();
    mockProcess();
    mockProcess();

    mockProcess(0, "feature/test");
    mockProcess(0, "");
    mockProcess(0, "");

    const result = await inspectQuality({
      workspacePath: process.cwd(),
      sonarProjectKey: "test-project",
    });

    expect(result.status).toBe("passed");
    expect(result.sonarQubeGate.status).toBe("not_computed");
    expect(sonarGateMock).toHaveBeenCalledWith(
      expect.objectContaining({ revision: undefined }),
    );
  });

  it("keeps local verification passed when SonarQube gate fails", async () => {
    mockProcess();
    mockProcess();
    mockProcess();

    mockProcess(0, "feature/test");
    mockProcess(0, "abc123");
    mockProcess(0, "");

    sonarGateMock.mockResolvedValueOnce({
      status: "failed",
      projectKey: "test-project",
      branch: "feature/test",
      revision: "abc123",
      message: "SonarQube Quality Gate failed.",
    });

    const result = await inspectQuality({
      workspacePath: process.cwd(),
      sonarProjectKey: "test-project",
    });

    expect(result.status).toBe("passed");
    expect(result.sonarQubeGate.status).toBe("failed");
  });
});
