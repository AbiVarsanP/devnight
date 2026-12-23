
import { beforeEach, describe, expect, it, vi } from "vitest";

import { GitHubClient } from "../../src/services/github-client.js";

const fetchMock = vi.fn();

function mockGitHubResponse(data: unknown, status = 200) {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify(data), {
      status,
      headers: { "Content-Type": "application/json" },
    }),
  );
}

function createClient(timeoutMs?: number, token?: string) {
  return new GitHubClient({
    owner: "example",
    repo: "repo",
    timeoutMs,
    token,
  });
}

describe("GitHub Client", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    fetchMock.mockReset();
  });

  it("retrieves repository information", async () => {
    mockGitHubResponse({
      name: "repo",
      full_name: "example/repo",
      description: "Test repository",
      html_url: "https://github.com/example/repo",
      default_branch: "main",
      visibility: "public",
    });

    const result = await createClient().getRepository();

    expect(result.full_name).toBe("example/repo");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://api.github.com/repos/example/repo",
    );
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
  });

  it("retrieves open issues and excludes pull requests", async () => {
    mockGitHubResponse([
      {
        number: 1,
        title: "Fix failing test",
        body: "A unit test needs correction.",
        state: "open",
        html_url: "https://github.com/example/repo/issues/1",
        labels: [{ name: "bug" }],
      },
      {
        number: 2,
        title: "Pull request",
        state: "open",
        html_url: "https://github.com/example/repo/pull/2",
        labels: [],
        pull_request: { url: "https://api.github.com/repos/example/repo/pulls/2" },
      },
    ]);

    const result = await createClient().getOpenIssues();

    expect(result).toHaveLength(1);
    expect(result[0].title).toBe("Fix failing test");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retrieves subsequent issue pages when a page is full", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({
      number: index + 1,
      title: `Issue ${index + 1}`,
      body: null,
      state: "open",
      html_url: `https://github.com/example/repo/issues/${index + 1}`,
      labels: [],
    }));

    mockGitHubResponse(firstPage);
    mockGitHubResponse([]);

    const result = await createClient().getOpenIssues();

    expect(result).toHaveLength(100);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][0]).toContain("page=2");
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

    const result = await createClient().getFailedWorkflowRuns();

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(101);
    expect(result[0].conclusion).toBe("failure");
  });

  it("rejects an invalid owner", () => {
    expect(
      () => new GitHubClient({ owner: "invalid owner!", repo: "repo" }),
    ).toThrow("Invalid GitHub repository owner.");
  });

  it("rejects an invalid repository name", () => {
    expect(
      () => new GitHubClient({ owner: "example", repo: "invalid repo!" }),
    ).toThrow("Invalid GitHub repository name.");
  });

  it("rejects an invalid timeout", () => {
    expect(
      () => new GitHubClient({ owner: "example", repo: "repo", timeoutMs: 0 }),
    ).toThrow("GitHub API timeout must be positive.");
  });

  it("rejects unsuccessful HTTP responses", async () => {
    mockGitHubResponse({ message: "Not Found" }, 404);

    await expect(createClient().getRepository()).rejects.toThrow(
      "GitHub API request failed: HTTP 404",
    );
  });

  it("rejects invalid JSON responses", async () => {
    fetchMock.mockResolvedValueOnce(
      new Response("not-json", {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(createClient().getRepository()).rejects.toThrow(
      "GitHub API returned invalid JSON.",
    );
  });

  it("rejects malformed repository responses", async () => {
    mockGitHubResponse({ name: "repo" });

    await expect(createClient().getRepository()).rejects.toThrow(
      "GitHub API returned an invalid repository response.",
    );
  });

  it("rejects malformed issue responses", async () => {
    mockGitHubResponse([{ number: "invalid" }]);

    await expect(createClient().getOpenIssues()).rejects.toThrow(
      "GitHub API returned an invalid issue.",
    );
  });

  it("rejects malformed workflow responses", async () => {
    mockGitHubResponse({ workflow_runs: [{ id: "invalid" }] });

    await expect(createClient().getFailedWorkflowRuns()).rejects.toThrow(
      "GitHub API returned an invalid workflow run.",
    );
  });

  it("sends a bearer token when configured", async () => {
    mockGitHubResponse({
      name: "repo",
      full_name: "example/repo",
      description: null,
      html_url: "https://github.com/example/repo",
      default_branch: "main",
      visibility: "public",
    });

    await createClient(undefined, "test-github-token").getRepository();

    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe(
      "Bearer test-github-token",
    );
  });
});
