import type { DevNightConfig } from "../config/env.js";
import { collectGitHubFindings } from "../services/github-findings.js";
import { collectSonarQubeFindings } from "../services/sonarqube-client.js";
import {
  normalizeFindings,
  type MaintenanceTask,
} from "../tools/repository-scout.js";

export async function scanRepository(
  config: DevNightConfig,
): Promise<MaintenanceTask[]> {
  const sonarToken = process.env.SONAR_TOKEN?.trim();

  const [githubFindings, sonarFindings] = await Promise.all([
    collectGitHubFindings({
      owner: config.githubOwner,
      repo: config.githubRepo,
      token: config.githubToken,
    }),
    sonarToken
      ? collectSonarQubeFindings({
          projectKey:
            process.env.DEVNIGHT_SONAR_PROJECT_KEY?.trim() ||
            `${config.githubOwner}_${config.githubRepo}`,
          token: sonarToken,
        })
      : Promise.resolve([]),
  ]);

  return normalizeFindings([
    ...githubFindings,
    ...sonarFindings,
  ]);
}