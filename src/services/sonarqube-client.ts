import type {
  FindingSeverity,
  RepositoryFinding,
} from "../tools/repository-scout.js";

import { resolveSonarQubeBaseUrl } from "./sonarqube-url.js";

interface SonarQubeIssue {
  key: string;
  message: string;
  severity: string;
  component: string;
  line?: number;
  rule: string;
}

interface SonarQubeSearchResponse {
  total: number;
  issues: SonarQubeIssue[];
  paging?: {
    total: number;
  };
}

export interface SonarQubeClientOptions {
  projectKey: string;
  token?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

function mapSeverity(severity: string): FindingSeverity {
  switch (severity.toUpperCase()) {
    case "BLOCKER":
    case "CRITICAL":
      return "critical";
    case "MAJOR":
      return "high";
    case "MINOR":
      return "medium";
    default:
      return "low";
  }
}

export function mapSonarQubeIssues(
  issues: SonarQubeIssue[],
  projectKey: string,
): RepositoryFinding[] {
  return issues.map((issue) => ({
    id: issue.key,
    source: "sonarqube",
    title: issue.message || issue.rule,
    description: [
      `Rule: ${issue.rule}`,
      `Component: ${issue.component}`,
      issue.line !== undefined ? `Line: ${issue.line}` : "",
      `Severity: ${issue.severity}`,
    ].filter(Boolean).join("\n"),
    severity: mapSeverity(issue.severity),
    state: "open",
    url:
      `https://sonarcloud.io/project/issues` +
      `?id=${encodeURIComponent(projectKey)}` +
      `&issues=${encodeURIComponent(issue.key)}`,
  }));
}

export async function collectSonarQubeFindings(
  options: SonarQubeClientOptions,
): Promise<RepositoryFinding[]> {
  const token = options.token ?? process.env.SONAR_TOKEN;

  if (!token?.trim()) {
    throw new Error("SONAR_TOKEN is required for SonarQube scanning.");
  }

  if (!/^[a-zA-Z0-9_.:-]+$/.test(options.projectKey)) {
    throw new Error("Invalid SonarQube project key.");
  }

  const baseUrl = resolveSonarQubeBaseUrl(options.baseUrl).origin;
  const fetchImpl = options.fetchImpl ?? fetch;
  const pageSize = 100;
  const findings: RepositoryFinding[] = [];

  let page = 1;
  let total = 0;

  do {
    const url = new URL(`${baseUrl}/api/issues/search`);
    url.searchParams.set("componentKeys", options.projectKey);
    url.searchParams.set("resolved", "false");
    url.searchParams.set("ps", String(pageSize));
    url.searchParams.set("p", String(page));

    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(30_000),
    });

    if (!response.ok) {
      throw new Error(
        `SonarQube API request failed with HTTP ${response.status}.`,
      );
    }

    const data = (await response.json()) as SonarQubeSearchResponse;

    if (
      !data ||
      !Array.isArray(data.issues) ||
      !Number.isSafeInteger(data.paging?.total ?? data.total) ||
      (data.paging?.total ?? data.total) < 0
    ) {
      throw new Error("SonarQube API returned an invalid issues response.");
    }

    const issues = data.issues;

    const validIssues = issues.filter(
      (issue) =>
        issue &&
        typeof issue.key === "string" &&
        typeof issue.message === "string" &&
        typeof issue.severity === "string" &&
        typeof issue.component === "string" &&
        typeof issue.rule === "string" &&
        (
          issue.line === undefined ||
          (Number.isSafeInteger(issue.line) && issue.line > 0)
        ),
    );

    if (validIssues.length !== issues.length) {
      throw new Error("SonarQube API returned malformed issue records.");
    }

    total = data.paging?.total ?? data.total;

    findings.push(...mapSonarQubeIssues(validIssues, options.projectKey));

    page++;

    if (page > 100) {
      throw new Error(
        "SonarQube issue pagination exceeded the 10,000-result safety limit.",
      );
    }
  } while (findings.length < total);

  return findings;
}