export interface GitHubIssue {
  number: number;
  title: string;
  body: string | null;
  state: string;
  html_url: string;
  labels: Array<{ name: string }>;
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
  token?: string;
}

const API_BASE = "https://api.github.com";
const API_VERSION = "2022-11-28";
const PAGE_SIZE = 100;
const MAX_ISSUE_PAGES = 10;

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
    throw new Error("GitHub API timeout must be positive.");
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function requestJson<T>(
  path: string,
  timeoutMs: number,
  token?: string,
): Promise<T> {
  const response = await fetch(`${API_BASE}/${path}`, {
    method: "GET",
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": API_VERSION,
      "User-Agent": "DevNight-Maintenance-Agent",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!response.ok) {
    throw new Error(
      `GitHub API request failed: HTTP ${response.status} ${response.statusText}`,
    );
  }

  try {
    return (await response.json()) as T;
  } catch {
    throw new Error("GitHub API returned invalid JSON.");
  }
}

function validateRepository(value: unknown): GitHubRepository {
  if (
    !isRecord(value) ||
    typeof value.name !== "string" ||
    typeof value.full_name !== "string" ||
    typeof value.html_url !== "string" ||
    typeof value.default_branch !== "string" ||
    typeof value.visibility !== "string" ||
    (value.description !== null &&
      typeof value.description !== "string")
  ) {
    throw new Error("GitHub API returned an invalid repository response.");
  }

  return value as unknown as GitHubRepository;
}

function validateIssue(value: unknown): GitHubIssue {
  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.number) ||
    typeof value.title !== "string" ||
    (value.body !== null && typeof value.body !== "string") ||
    typeof value.state !== "string" ||
    typeof value.html_url !== "string" ||
    !Array.isArray(value.labels) ||
    !value.labels.every(
      (label) => isRecord(label) && typeof label.name === "string",
    )
  ) {
    throw new Error("GitHub API returned an invalid issue.");
  }

  return value as unknown as GitHubIssue;
}

function validateWorkflowRun(value: unknown): GitHubWorkflowRun {
  if (
    !isRecord(value) ||
    !Number.isSafeInteger(value.id) ||
    typeof value.name !== "string" ||
    typeof value.display_title !== "string" ||
    typeof value.status !== "string" ||
    (value.conclusion !== null &&
      typeof value.conclusion !== "string") ||
    typeof value.html_url !== "string" ||
    typeof value.head_branch !== "string" ||
    typeof value.created_at !== "string"
  ) {
    throw new Error("GitHub API returned an invalid workflow run.");
  }

  return value as unknown as GitHubWorkflowRun;
}

export class GitHubClient {
  private readonly owner: string;
  private readonly repo: string;
  private readonly token?: string;
  private readonly timeoutMs: number;

  constructor(options: GitHubClientOptions) {
    validateOptions(options);

    this.owner = options.owner;
    this.repo = options.repo;
    this.token = options.token?.trim() || undefined;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  private get repositoryPath(): string {
    return `repos/${this.owner}/${this.repo}`;
  }

  async getRepository(): Promise<GitHubRepository> {
    const response = await requestJson<unknown>(
      this.repositoryPath,
      this.timeoutMs,
      this.token,
    );

    return validateRepository(response);
  }

  async getOpenIssues(): Promise<GitHubIssue[]> {
    const issues: GitHubIssue[] = [];

    for (let page = 1; page <= MAX_ISSUE_PAGES; page += 1) {
      const response = await requestJson<unknown>(
        `${this.repositoryPath}/issues?state=open&per_page=${PAGE_SIZE}&page=${page}`,
        this.timeoutMs,
        this.token,
      );

      if (!Array.isArray(response)) {
        throw new Error("GitHub API returned an invalid issues response.");
      }

      const pageIssues = response
        .filter(
          (item) =>
            isRecord(item) &&
            !Object.prototype.hasOwnProperty.call(item, "pull_request"),
        )
        .map(validateIssue);

      issues.push(...pageIssues);

      if (response.length < PAGE_SIZE) {
        return issues;
      }
    }

    throw new Error(
      `GitHub issue pagination exceeded the ${MAX_ISSUE_PAGES}-page safety limit.`,
    );
  }

  async getFailedWorkflowRuns(): Promise<GitHubWorkflowRun[]> {
    const response = await requestJson<unknown>(
      `${this.repositoryPath}/actions/runs?per_page=${PAGE_SIZE}`,
      this.timeoutMs,
      this.token,
    );

    if (!isRecord(response) || !Array.isArray(response.workflow_runs)) {
      throw new Error("GitHub API returned an invalid workflow runs response.");
    }

    return response.workflow_runs
      .map(validateWorkflowRun)
      .filter((run) => run.conclusion === "failure");
  }
}
