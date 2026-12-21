import { resolveSonarQubeBaseUrl } from "./sonarqube-url.js";

export type SonarQubeGateStatus =
  | "passed"
  | "failed"
  | "not_computed"
  | "not_configured"
  | "not_applicable"
  | "error";

export interface SonarQubeGateResult {
  status: SonarQubeGateStatus;
  projectKey?: string;
  branch?: string;
  revision?: string;
  analysisId?: string;
  message: string;
  conditions?: Array<{
    metric: string;
    status: string;
    actualValue?: string;
    errorThreshold?: string;
  }>;
}

interface AnalysisSearchResponse {
  analyses?: Array<{
    key: string;
    revision?: string;
  }>;
}

interface SonarQubeGateResponse {
  projectStatus?: {
    status?: string;
    conditions?: Array<{
      metricKey: string;
      status: string;
      actualValue?: string;
      errorThreshold?: string;
    }>;
  };
}

export interface SonarQubeGateOptions {
  projectKey?: string;
  branch?: string;
  revision?: string;
  workingTreeClean?: boolean;
  token?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export async function checkSonarQubeQualityGate(
  options: SonarQubeGateOptions,
): Promise<SonarQubeGateResult> {
  const projectKey = options.projectKey?.trim();
  const branch = options.branch?.trim();
  const revision = options.revision?.trim();
  const token = (options.token ?? process.env.SONAR_TOKEN)?.trim();

  const baseResult = { projectKey, branch, revision };

  if (!projectKey || !token) {
    return {
      ...baseResult,
      status: "not_configured",
      message: "SonarQube project key or token is not configured.",
    };
  }

  if (!branch || !revision || options.workingTreeClean !== true) {
    return {
      ...baseResult,
      status: "not_computed",
      message:
        "A clean working tree, Git branch, and expected revision are required for Quality Gate verification.",
    };
  }

  const fetchImpl = options.fetchImpl ?? fetch;

  try {
    const baseUrl = resolveSonarQubeBaseUrl(options.baseUrl).origin;
    const analysisUrl = new URL(
      "/api/project_analyses/search",
      baseUrl,
    );
    analysisUrl.searchParams.set("project", projectKey);
    analysisUrl.searchParams.set("branch", branch);
    analysisUrl.searchParams.set("ps", "20");

    const analysisResponse = await fetchImpl(analysisUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(30_000),
    });

    if (analysisResponse.status === 404) {
      return {
        ...baseResult,
        status: "not_computed",
        message: `No SonarQube analysis is available for branch ${branch}.`,
      };
    }

    if (!analysisResponse.ok) {
      return {
        ...baseResult,
        status: "error",
        message: `SonarQube analysis API returned HTTP ${analysisResponse.status}.`,
      };
    }

    const analysisData =
      (await analysisResponse.json()) as AnalysisSearchResponse;

    const matchingAnalysis = analysisData.analyses?.find(
      (analysis) => analysis.revision === revision,
    );

    if (!matchingAnalysis) {
      return {
        ...baseResult,
        status: "not_computed",
        message:
          "No SonarQube analysis matches the expected Git revision.",
      };
    }

    const gateUrl = new URL(
      "/api/qualitygates/project_status",
      baseUrl,
    );
    gateUrl.searchParams.set("analysisId", matchingAnalysis.key);

    const gateResponse = await fetchImpl(gateUrl, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(30_000),
    });

    if (!gateResponse.ok) {
      return {
        ...baseResult,
        analysisId: matchingAnalysis.key,
        status: "error",
        message: `SonarQube Quality Gate API returned HTTP ${gateResponse.status}.`,
      };
    }

    const gateData =
      (await gateResponse.json()) as SonarQubeGateResponse;
    const projectStatus = gateData.projectStatus;

    if (!projectStatus?.status || projectStatus.status === "NONE") {
      return {
        ...baseResult,
        analysisId: matchingAnalysis.key,
        status: "not_computed",
        message: "SonarQube has not computed a Quality Gate result.",
      };
    }

    if (
      projectStatus.status !== "OK" &&
      projectStatus.status !== "ERROR" &&
      projectStatus.status !== "WARN"
    ) {
      return {
        ...baseResult,
        analysisId: matchingAnalysis.key,
        status: "error",
        message: `SonarQube returned an unexpected Quality Gate status: ${projectStatus.status}.`,
      };
    }

    const passed = projectStatus.status === "OK";

    return {
      ...baseResult,
      analysisId: matchingAnalysis.key,
      status: passed ? "passed" : "failed",
      message: passed
        ? "SonarQube Quality Gate passed for the expected Git revision."
        : "SonarQube Quality Gate failed for the expected Git revision.",
      conditions: projectStatus.conditions?.map((condition) => ({
        metric: condition.metricKey,
        status: condition.status,
        actualValue: condition.actualValue,
        errorThreshold: condition.errorThreshold,
      })),
    };
  } catch (error) {
    return {
      ...baseResult,
      status: "error",
      message:
        error instanceof Error
          ? error.message
          : "Unable to retrieve SonarQube Quality Gate.",
    };
  }
}
