import { execFile } from "node:child_process";

export interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  state: string;
  html_url: string;
  labels: Array<{
    name: string;
  }>;
}

export interface GitHubWorkflowRun {
  id: number;
  name: string;
  display_title: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  head_branch: string;
  created_at: string;
}

export interface GitHubRepository {
  name: string;
  full_name: string;
  description: string | null;
  html_url: string;
  default_branch: string;
  visibility: string;
}

export interface GitHubClientOptions {
  owner: string;
  repo: string;
  timeoutMs?: number;
}

function validateOptions(options: GitHubClientOptions): void {
  if (!/^[a-zA-Z0-9-]+$/.test(options.owner)) {
    throw new Error("Invalid GitHub repository owner.");
  }

  if (!/^[a-zA-Z0-9._-]+$/.test(options.repo)) {
    throw new Error("Invalid GitHub repository name.");
  }

  if (
    options.timeoutMs !== undefined &&
    (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0)
  ) {
    throw new Error("GitHub CLI timeout must be positive.");
  }
}

function runGh<T>(
  args: string[],
  timeoutMs: number,
): Promise<T> {
  return new Promise((resolve, reject) => {
    execFile(
      "gh",
      args,
      {
        timeout: timeoutMs,
        windowsHide: true,
        maxBuffer: 5 * 1024 * 1024,
        encoding: "utf8",
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(
            new Error(
              `GitHub CLI request failed: ${
                stderr.trim() || error.message
              }`,
            ),
          );
          return;
        }

        try {
          resolve(JSON.parse(stdout) as T);
        } catch {
          reject(
            new Error("GitHub CLI returned invalid JSON."),
          );
        }
      },
    );
  });
}

export class GitHubClient {
  private readonly owner: string;
  private readonly repo: string;
  private readonly timeoutMs: number;

  constructor(options: GitHubClientOptions) {
    validateOptions(options);

    this.owner = options.owner;
    this.repo = options.repo;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  private get repositoryPath(): string {
    return `repos/${this.owner}/${this.repo}`;
  }

  async getRepository(): Promise<GitHubRepository> {
    return runGh<GitHubRepository>(
      ["api", this.repositoryPath],
      this.timeoutMs,
    );
  }

  async getOpenIssues(): Promise<GitHubIssue[]> {
    return runGh<GitHubIssue[]>(
      [
        "api",
        "--paginate",
        `${this.repositoryPath}/issues?state=open&per_page=100`,
        "--jq",
        '[.[] | select(.pull_request == null)]',
      ],
      this.timeoutMs,
    );
  }

  async getFailedWorkflowRuns(): Promise<GitHubWorkflowRun[]> {
    const response = await runGh<{
      workflow_runs: GitHubWorkflowRun[];
    }>(
      [
        "api",
        `${this.repositoryPath}/actions/runs?per_page=100`,
      ],
      this.timeoutMs,
    );

    return response.workflow_runs.filter(
      (run) => run.conclusion === "failure",
    );
  }
}
