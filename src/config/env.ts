export interface DevNightConfig {
  githubOwner: string;
  githubRepo: string;
  githubToken?: string;
  workspacePath: string;
  scanIntervalMs: number;
}

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

export function loadConfig(): DevNightConfig {
  const scanIntervalMs = Number(
    process.env.DEVNIGHT_SCAN_INTERVAL_MS ?? 300_000,
  );

  if (!Number.isFinite(scanIntervalMs) || scanIntervalMs < 60_000) {
    throw new Error("Scan interval must be at least 60000 milliseconds.");
  }

  return {
    githubOwner: requiredEnv("DEVNIGHT_GITHUB_OWNER"),
    githubRepo: requiredEnv("DEVNIGHT_GITHUB_REPO"),
    githubToken: process.env.DEVNIGHT_GITHUB_TOKEN?.trim() || undefined,
    workspacePath: requiredEnv("DEVNIGHT_WORKSPACE"),
    scanIntervalMs,
  };
}