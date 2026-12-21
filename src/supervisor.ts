import { randomUUID } from "node:crypto";
import {
  mkdir,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import type { DevNightConfig } from "./config/env.js";
import { TaskLedger } from "./storage/task-ledger.js";
import { acquireProcessLock } from "./storage/process-lock.js";
import { runMaintenanceCycleLocked } from "./controller.js";
import { SessionLogger } from "./services/session-logger.js";
import {
  generateSessionReport,
  type SessionEvent,
} from "./services/session-report.js";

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
  await mkdir(dirname(logFilePath), { recursive: true });

  const sessionId = randomUUID();
  const sessionDirectory = join(
    storageDirectory,
    "sessions",
    sessionId,
  );

  await mkdir(sessionDirectory, { recursive: true });

  const logger = new SessionLogger(logFilePath);
  const sessionLogger = new SessionLogger(
    join(sessionDirectory, "events.jsonl"),
  );
  const sessionEvents: SessionEvent[] = [];

  const recordEvent = async (
    event: string,
    details: Record<string, unknown> = {},
  ) => {
    const timestamp = new Date().toISOString();

    sessionEvents.push({
      event,
      sessionId,
      timestamp,
      ...details,
    });

    await Promise.all([
      logger.log(event, sessionId, details),
      sessionLogger.log(event, sessionId, details),
    ]);
  };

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
  let startedAtMs: number | undefined;
  let startedAt: string | undefined;
  let cycleNumber = 0;
  let sessionFailure: unknown;
  let ledger: TaskLedger | undefined;

  try {
    lock = await acquireProcessLock(
      join(storageDirectory, "controller.lock"),
    );

    ledger = new TaskLedger(
      join(storageDirectory, "task-ledger.json"),
    );
    await ledger.initialize();
    startedAtMs = Date.now();
    startedAt = new Date(startedAtMs).toISOString();

    const endsAt = startedAtMs + durationMs;

    await recordEvent("session_started", {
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

    while (!shutdown.signal.aborted && Date.now() < endsAt) {
      cycleNumber += 1;
      const cycleStartedAt = new Date().toISOString();

      await recordEvent("cycle_started", {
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

        await recordEvent("cycle_completed", {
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

        await recordEvent("cycle_failed", {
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
  } catch (error) {
    sessionFailure = error;

    const message =
      error instanceof Error ? error.message : String(error);

    console.error(`Supervisor session failed: ${message}`);

    try {
      await recordEvent("session_failed", {
        error: message,
        endedAt: new Date().toISOString(),
      });
    } catch (loggingError) {
      console.error("Could not record session failure:", loggingError);
    }
  } finally {
    try {
      const reportStartedAt = startedAt;
      const reportStartedAtMs = startedAtMs;

      if (
        reportStartedAt !== undefined &&
        reportStartedAtMs !== undefined
      ) {
        const completedAt = new Date().toISOString();
        const reason =
          sessionFailure !== undefined
            ? "fatal_error"
            : shutdown.signal.aborted
              ? "graceful_shutdown"
              : "duration_elapsed";

        try {
          await recordEvent("session_stopped", {
            reason,
            endedAt: completedAt,
            elapsedMs: Date.now() - reportStartedAtMs,
            cyclesStarted: cycleNumber,
          });
        } catch (error) {
          console.error("Could not record session stop:", error);
        }

        const sessionTasks = (ledger?.getEntries() ?? []).filter(
          (task) =>
            task.updatedAt >= reportStartedAt &&
            task.updatedAt <= completedAt,
        );

        const report = generateSessionReport({
          sessionId,
          repository: `${config.githubOwner}/${config.githubRepo}`,
          startedAt: reportStartedAt,
          completedAt,
          reason,
          events: sessionEvents,
          tasks: sessionTasks,
        });

        const results = await Promise.allSettled([
          writeFile(
            join(sessionDirectory, "events.jsonl"),
            sessionEvents.map((event) => JSON.stringify(event)).join("\n") + "\n",
            "utf8",
          ),
          writeFile(
            join(sessionDirectory, "morning-report.md"),
            report.markdown,
            "utf8",
          ),
          writeFile(
            join(sessionDirectory, "morning-report.json"),
            report.json,
            "utf8",
          ),
        ]);

        for (const result of results) {
          if (result.status === "rejected") {
            console.error("Session report file could not be written:", result.reason);
          }
        }

        console.log("\n=== DevNight Session Ended ===");
        console.log(`Cycles started: ${cycleNumber}`);
        console.log(`Tasks updated during this session: ${report.summary.total}`);
        console.log(`Tasks completed: ${report.summary.completed}`);
        console.log(`Tasks awaiting approval: ${report.summary.awaitingApproval}`);
        console.log(`Session report: ${sessionDirectory}`);
      }
    } catch (error) {
      console.error("Session finalization failed:", error);
    } finally {
      options.signal?.removeEventListener("abort", onExternalAbort);
      process.removeListener("SIGINT", onSigint);
      process.removeListener("SIGTERM", onSigterm);

      if (lock) {
        try {
          await lock.release();
          console.log("Supervisor lock released.");
        } catch (error) {
          console.error("Could not release supervisor lock:", error);
        }
      }
    }
  }

  if (sessionFailure !== undefined) {
    throw sessionFailure;
  }
}
