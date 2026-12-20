import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { DevNightConfig } from "./config/env.js";
import { TaskLedger } from "./storage/task-ledger.js";
import { acquireProcessLock } from "./storage/process-lock.js";
import { runMaintenanceCycleLocked } from "./controller.js";
import { SessionLogger } from "./services/session-logger.js";

export const DEFAULT_SESSION_DURATION_MS = 6 * 60 * 60 * 1000;

export interface SupervisorOptions {
  durationMs?: number;
  storageDirectory?: string;
  logFilePath?: string;
  signal?: AbortSignal;
}

function waitForNextCycle(
  delayMs: number,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) return Promise.resolve();

  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };

    const timer = setTimeout(finish, delayMs);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export async function runSupervisor(
  config: DevNightConfig,
  options: SupervisorOptions = {},
): Promise<void> {
  const durationMs =
    options.durationMs ?? DEFAULT_SESSION_DURATION_MS;
  const storageDirectory = options.storageDirectory ?? "./runs";
  const logFilePath = options.logFilePath ?? "./logs/sessions.jsonl";

  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error("Session duration must be a positive number.");
  }

  await mkdir(storageDirectory, { recursive: true });
  await mkdir(join(logFilePath, ".."), { recursive: true });

  const sessionId = randomUUID();
  const logger = new SessionLogger(
    logFilePath,
  );

  const shutdown = new AbortController();
  const requestShutdown = () => shutdown.abort();

  const onSigint = () => {
    console.log("\nCtrl+C received. Requesting graceful shutdown...");
    requestShutdown();
  };

  const onSigterm = () => {
    console.log("\nSIGTERM received. Requesting graceful shutdown...");
    requestShutdown();
  };

  const onExternalAbort = () => requestShutdown();

  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);
  options.signal?.addEventListener("abort", onExternalAbort, {
    once: true,
  });

  let lock: Awaited<ReturnType<typeof acquireProcessLock>> | undefined;

  try {
    lock = await acquireProcessLock(
      join(storageDirectory, "controller.lock"),
    );

    const ledger = new TaskLedger(
      join(storageDirectory, "task-ledger.json"),
    );
    await ledger.initialize();

    const startedAt = Date.now();
    const endsAt = startedAt + durationMs;

    await logger.log("session_started", sessionId, {
      repository: `${config.githubOwner}/${config.githubRepo}`,
      durationMs,
      plannedEndAt: new Date(endsAt).toISOString(),
      scanIntervalMs: config.scanIntervalMs,
    });

    console.log("\n=== DevNight Supervisor ===");
    console.log(`Session: ${sessionId}`);
    console.log(`Duration: ${durationMs / 3_600_000} hours`);
    console.log(`Scan interval: ${config.scanIntervalMs / 1000} seconds`);
    console.log(`Repository: ${config.githubOwner}/${config.githubRepo}`);

    let cycleNumber = 0;

    while (!shutdown.signal.aborted && Date.now() < endsAt) {
      cycleNumber += 1;
      const cycleStartedAt = new Date().toISOString();

      await logger.log("cycle_started", sessionId, {
        cycleNumber,
        startedAt: cycleStartedAt,
      });

      console.log(`\n=== Supervisor Cycle ${cycleNumber} ===`);

      try {
        const status = await runMaintenanceCycleLocked(
          config,
          ledger,
          storageDirectory,
          shutdown.signal,
        );

        await logger.log("cycle_completed", sessionId, {
          cycleNumber,
          status,
          startedAt: cycleStartedAt,
          endedAt: new Date().toISOString(),
        });

        if (status === "waiting" || status === "stopped") {
          if (!shutdown.signal.aborted) {
            throw new Error(
              `Unexpected ${status} cycle without a shutdown request.`,
            );
          }
          break;
        }
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);

        await logger.log("cycle_failed", sessionId, {
          cycleNumber,
          error: message,
          endedAt: new Date().toISOString(),
        });

        console.error(`Cycle ${cycleNumber} failed: ${message}`);

        if (shutdown.signal.aborted) break;
      }

      if (shutdown.signal.aborted || Date.now() >= endsAt) {
        break;
      }

      const remainingMs = endsAt - Date.now();
      await waitForNextCycle(
        Math.min(config.scanIntervalMs, remainingMs),
        shutdown.signal,
      );
    }

    await logger.log("session_stopped", sessionId, {
      reason: shutdown.signal.aborted
        ? "graceful_shutdown"
        : "duration_elapsed",
      endedAt: new Date().toISOString(),
      elapsedMs: Date.now() - startedAt,
      cyclesStarted: cycleNumber,
    });

    console.log("\n=== DevNight Session Ended ===");
    console.log(`Cycles started: ${cycleNumber}`);
    console.log(
      shutdown.signal.aborted
        ? "Shutdown completed."
        : "Session duration elapsed.",
    );
  } finally {
    options.signal?.removeEventListener("abort", onExternalAbort);
    process.removeListener("SIGINT", onSigint);
    process.removeListener("SIGTERM", onSigterm);

    if (lock) {
      await lock.release();
      console.log("Supervisor lock released.");
    }
  }
}
