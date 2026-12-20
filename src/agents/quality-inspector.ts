
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";

export type QualityCheckStatus = "passed" | "failed";

export interface QualityCheck {
  name: string;
  command: string;
  args: string[];
  exitCode: number | null;
  output: string;
  status: QualityCheckStatus;
  durationMs: number;
}

export interface QualityInspectorResult {
  status: QualityCheckStatus;
  checks: QualityCheck[];
  startedAt: string;
  completedAt: string;
}

export interface QualityInspectorOptions {
  workspacePath: string;
  timeoutMs?: number;
}

async function runCheck(
  name: string,
  command: string,
  args: string[],
  workspacePath: string,
  timeoutMs: number,
): Promise<QualityCheck> {
  const started = Date.now();

  return new Promise((resolve) => {
    let output = "";
    let settled = false;
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout>;

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);

      resolve({
        name,
        command,
        args,
        exitCode,
        output,
        status: exitCode === 0 && !timedOut ? "passed" : "failed",
        durationMs: Date.now() - started,
      });
    };

    try {
      const isNpm = command === "npm";

      const child = spawn(
        isNpm && process.platform === "win32" ? "npm.cmd" : command,
        args,
        {
          cwd: workspacePath,
          shell: isNpm && process.platform === "win32",
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );

      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");

      child.stdout.on("data", (chunk: string) => {
        output += chunk;
      });

      child.stderr.on("data", (chunk: string) => {
        output += chunk;
      });

      child.on("error", (error) => {
        output += error.message;
        finish(null);
      });

      child.on("close", (exitCode) => {
        finish(exitCode);
      });

      timer = setTimeout(() => {
        timedOut = true;
        output += "\nQuality check timed out.";
        child.kill();
        finish(null);
      }, timeoutMs);
    } catch (error) {
      output = error instanceof Error ? error.message : String(error);
      finish(null);
    }
  });
}

function createLocalCheck(
  name: string,
  output: string,
  passed: boolean,
): QualityCheck {
  return {
    name,
    command: "local",
    args: [],
    exitCode: passed ? 0 : 1,
    output,
    status: passed ? "passed" : "failed",
    durationMs: 0,
  };
}

export async function inspectQuality(
  options: QualityInspectorOptions,
): Promise<QualityInspectorResult> {
  if (!options.workspacePath.trim()) {
    throw new Error("A workspace path is required.");
  }

  if (!isAbsolute(options.workspacePath)) {
    throw new Error("An absolute workspace path is required.");
  }

  const timeoutMs = options.timeoutMs ?? 120_000;

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new Error("Invalid quality check timeout.");
  }

  const startedAt = new Date().toISOString();
  const checks: QualityCheck[] = [];

  const packageJson = join(options.workspacePath, "package.json");

  if (existsSync(packageJson)) {
    const qualityCommands: Array<[string, string[]]> = [
      ["tests", ["test"]],
      ["typecheck", ["run", "typecheck"]],
      ["build", ["run", "build"]],
    ];

    for (const [name, args] of qualityCommands) {
      const result = await runCheck(
        name,
        "npm",
        args,
        options.workspacePath,
        timeoutMs,
      );

      checks.push(result);

      if (result.status === "failed") break;
    }
  } else {
    const readmePath = join(options.workspacePath, "README.md");

    if (!existsSync(readmePath)) {
      checks.push(
        createLocalCheck(
          "README validation",
          "README.md is missing.",
          false,
        ),
      );
    } else {
      let readme = "";

      try {
        readme = readFileSync(readmePath, "utf8");
      } catch (error) {
        readme = error instanceof Error ? error.message : String(error);
      }

      const validReadme =
        readme.trim().length > 0 && /^#\s+.+/m.test(readme);

      checks.push(
        createLocalCheck(
          "README validation",
          validReadme
            ? "README exists, is non-empty, and contains a Markdown heading."
            : "README must be non-empty and contain a Markdown heading.",
          validReadme,
        ),
      );
    }

    if (checks.every((check) => check.status === "passed")) {
      const result = await runCheck(
        "git whitespace",
        "git",
        ["diff", "--check"],
        options.workspacePath,
        timeoutMs,
      );

      checks.push(result);
    }
  }

  return {
    status:
      checks.length > 0 && checks.every((check) => check.status === "passed")
        ? "passed"
        : "failed",
    checks,
    startedAt,
    completedAt: new Date().toISOString(),
  };
}
