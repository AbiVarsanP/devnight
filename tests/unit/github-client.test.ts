import { describe, expect, it, vi, beforeEach } from "vitest";

const { execFileMock } = vi.hoisted(() => ({
  execFileMock: vi.fn(),
}));

vi.mock("node:child_process", () => ({
  execFile: execFileMock,
}));

import { GitHubClient } from "../../src/services/github-client.js";

function mockGitHubResponse(data: unknown) {
  execFileMock.mockImplementationOnce(
    (
      _command: string,
      _args: string[],
      _options: unknown,
      callback: (
        error: Error | null,
        stdout: string,
        stderr: string,
      ) => void,
    ) => {
      queueMicrotask(() => {
        callback(null, JSON.stringify(data), "");
      });

      return {} as never;
    },
  );
}

describe("GitHub Client", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("retrieves repository information", async () => {
    const repository = {
      name: "devnight-playground",
      full_name: "AbiVarsanP/devnight-playground",
      description: "Controlled maintenance test repository",
      html_url: "https://github.com/AbiVarsanP/devnight-playground",
      default_branch: "main",
      visibility: "public",
    };

    mockGitHubResponse(repository);

    const client = new GitHubClient({
      owner: "AbiVarsanP",
      repo: "devnight-playground",
    });

    const result = await client.getRepository();

    expect(result.full_name).toBe(
      "AbiVarsanP/devnight-playground",
    );
    expect(execFileMock).toHaveBeenCalledTimes(1);
  });

  it("retrieves open issues", async () => {
    const issues = [
      {
        number: 1,
        title: "Fix failing test",
        body: "A unit test needs correction.",
        state: "open",
        html_url: "https://github.com/example/repo/issues/1",
        labels: [{ name: "bug" }],
      },
    ];

    mockGitHubResponse(issues);

    const client = new GitHubClient({
      owner: "example",
      repo: "repo",
    });

    const result = await client.getOpenIssues();

    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Fix failing test");
  });

  it("retrieves only failed workflow runs", async () => {
    mockGitHubResponse({
      workflow_runs: [
        {
          id: 101,
          name: "CI",
          display_title: "Build project",
          status: "completed",
          conclusion: "failure",
          html_url: "https://github.com/example/repo/actions/runs/101",
          head_branch: "main",
          created_at: "2026-12-20T10:00:00Z",
        },
        {
          id: 102,
          name: "CI",
          display_title: "Test project",
          status: "completed",
          conclusion: "success",
          html_url: "https://github.com/example/repo/actions/runs/102",
          head_branch: "main",
          created_at: "2026-12-20T11:00:00Z",
        },
      ],
    });

    const client = new GitHubClient({
      owner: "example",
      repo: "repo",
    });

    const result = await client.getFailedWorkflowRuns();

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(101);
    expect(result[0].conclusion).toBe("failure");
  });

  it("rejects an invalid owner", () => {
    expect(
      () =>
        new GitHubClient({
          owner: "invalid owner!",
          repo: "repo",
        }),
    ).toThrow("Invalid GitHub repository owner.");
  });

  it("rejects an invalid repository name", () => {
    expect(
      () =>
        new GitHubClient({
          owner: "example",
          repo: "invalid repo!",
        }),
    ).toThrow("Invalid GitHub repository name.");
  });

  it("rejects an invalid timeout", () => {
    expect(
      () =>
        new GitHubClient({
          owner: "example",
          repo: "repo",
          timeoutMs: 0,
        }),
    ).toThrow("GitHub CLI timeout must be positive.");
  });

  it("rejects invalid JSON responses", async () => {
    execFileMock.mockImplementationOnce(
      (
        _command: string,
        _args: string[],
        _options: unknown,
        callback: (
          error: Error | null,
          stdout: string,
          stderr: string,
        ) => void,
      ) => {
        queueMicrotask(() => {
          callback(null, "not-json", "");
        });

        return {} as never;
      },
    );

    const client = new GitHubClient({
      owner: "example",
      repo: "repo",
    });

    await expect(client.getRepository()).rejects.toThrow(
      "GitHub CLI returned invalid JSON.",
    );
  });
});