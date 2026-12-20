import type { DevNightConfig } from "../config/env.js";
import { collectGitHubFindings } from "../services/github-findings.js";
import {
  normalizeFindings,
  type MaintenanceTask,
} from "../tools/repository-scout.js";

export async function scanRepository(
  config: DevNightConfig,
): Promise<MaintenanceTask[]> {
  const findings = await collectGitHubFindings({
    owner: config.githubOwner,
    repo: config.githubRepo,
  });

  return normalizeFindings(findings);
}