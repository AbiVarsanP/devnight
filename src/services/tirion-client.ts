
import { spawn } from "node:child_process";
import { join } from "node:path";
import {
  parseTirionJsonl,
  type TirionResult,
} from "./tirion-parser.js";

export interface TirionClientOptions {
  cwd?: string;
  executablePath?: string;
  timeoutMs?: number;
  maxModelRequests?: number;
  terminationGraceMs?: number;
}

export interface TirionExecution {
  result: TirionResult;
  exitCode: number | null;
  stderr: string;
  timedOut: boolean;
  processError?: string;
  ok: boolean;
}

export async function runTirion(
  prompt: string,
  options: TirionClientOptions = {},
): Promise<TirionExecution> {
  if (!prompt.trim()) {
    throw new Error("Tirion prompt cannot be empty.");
  }

  const timeoutMs = options.timeoutMs ?? 120_000;
  const maxModelRequests = options.maxModelRequests ?? 1;
  const terminationGraceMs = options.terminationGraceMs ?? 2_000;

  if (
    !Number.isFinite(timeoutMs) ||
    timeoutMs <= 0 ||
    !Number.isInteger(maxModelRequests) ||
    maxModelRequests < 1 ||
    !Number.isFinite(terminationGraceMs) ||
    terminationGraceMs < 0
  ) {
    throw new Error("Invalid Tirion execution limits.");
  }

  const executablePath =
    options.executablePath ??
    (process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, "Programs", "tirion", "tirion.exe")
      : "tirion.exe");

  const args = [
    "--access", "workspace",
    "--shell-sandbox", "required",
    "--no-subagents",
    "--prompt-permission-mode", "fail-on-ask",
    "--prompt", prompt,
    "--format", "jsonl",
    "--max-model-requests", String(maxModelRequests),
    "--timeout", String(Math.ceil(timeoutMs / 1000)),
  ];

  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let processError: string | undefined;
    let settled = false;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let graceTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (exitCode: number | null) => {
      if (settled) return;
      settled = true;

      if (timer) clearTimeout(timer);
      if (graceTimer) clearTimeout(graceTimer);

      const result = parseTirionJsonl(stdout);

      if (timedOut || processError) {
        result.status = "failed";
      }

      const ok =
        !timedOut &&
        !processError &&
        exitCode === 0 &&
        result.status === "completed";

      resolve({
        result,
        exitCode,
        stderr,
        timedOut,
        processError,
        ok,
      });
    };

    let child;

    try {
      const childEnv = { ...process.env };
      delete childEnv.SONAR_TOKEN;

      child = spawn(executablePath, args, {
        cwd: options.cwd ?? process.cwd(),
        env: childEnv,
        shell: false,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      processError =
        error instanceof Error ? error.message : String(error);
      finish(null);
      return;
    }

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });

    child.stderr.on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", (error) => {
      processError = error.message;
      finish(null);
    });

    child.on("close", (exitCode) => {
      finish(exitCode);
    });

    timer = setTimeout(() => {
      timedOut = true;
      child.kill();

      graceTimer = setTimeout(() => {
        child.kill("SIGKILL");
        finish(null);
      }, terminationGraceMs);
    }, timeoutMs);
  });
}
