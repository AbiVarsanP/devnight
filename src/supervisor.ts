
import {
  mkdir,
  readFile,
  writeFile,
} from "node:fs/promises";
import { dirname, join } from "node:path";

import type { DevNightConfig } from "./config/env.js";
import { runMaintenanceCycleLocked } from "./controller.js";
import { CodingBudget } from "./storage/coding-budget.js";
import { SessionState } from "./storage/session-state.js";
import { TaskLedger } from "./storage/task-ledger.js";
import { acquireProcessLock } from "./storage/process-lock.js";
import { SessionLogger } from "./services/session-logger.js";
import {
  generateSessionReport,
  type SessionEvent,
} from "./services/session-report.js";

export const DEFAULT_SESSION_DURATION_MS = 6 * 60 * 60 * 1000;
export const MAX_CONSECUTIVE_CYCLE_FAILURES = 3;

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

async function loadSessionEvents(
  filePath: string,
  sessionId: string,
): Promise<SessionEvent[]> {
  try {
    const raw = await readFile(filePath, "utf8");

    return raw
      .split(/\r?\n/)
      .filter((line) => line.trim().length > 0)
      .map((line) => {
        const event: unknown = JSON.parse(line);

        if (
          !event ||
          typeof event !== "object" ||
          (event as SessionEvent).sessionId !== sessionId ||
          typeof (event as SessionEvent).event !== "string" ||
          typeof (event as SessionEvent).timestamp !== "string"
        ) {
          throw new Error("Session event log contains an invalid record.");
        }

        return event as SessionEvent;
      });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return [];
    }

    throw error;
  }
}

export async function runSupervisor(
  config: DevNightConfig,
  options: SupervisorOptions = {},
): Promise<void> {
  const durationMs =
    options.durationMs ?? DEFAULT_SESSION_DURATION_MS;
  const storageDirectory = options.storageDirectory ?? "./runs";
  const logFilePath = options.logFilePath ?? "./logs/sessions.jsonl";

  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
    throw new Error("Session duration must be a positive number.");
  }

  await mkdir(storageDirectory, { recursive: true });
  await mkdir(dirname(logFilePath), { recursive: true });

  let sessionId = "";
  let sessionDirectory = "";
  let sessionLogger: SessionLogger | undefined;
  let sessionState: SessionState | undefined;

  const logger = new SessionLogger(logFilePath);
  let sessionEvents: SessionEvent[] = [];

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
      sessionLogger?.log(event, sessionId, details),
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

  if (options.signal?.aborted) {
    requestShutdown();
  }

  let lock: Awaited<ReturnType<typeof acquireProcessLock>> | undefined;
  let startedAtMs: number | undefined;
  let startedAt: string | undefined;
  let endsAt: number | undefined;
  let cycleNumber = 0;
  let sessionFailure: unknown;
  let ledger: TaskLedger | undefined;
  let stopReason: string | undefined;

  try {
    lock = await acquireProcessLock(
      join(storageDirectory, "controller.lock"),
    );

    sessionState = new SessionState(
      join(storageDirectory, "active-session.json"),
    );

    const initialization = await sessionState.initialize(durationMs);
    const state = initialization.state;

    sessionId = state.sessionId;
    sessionDirectory = join(storageDirectory, "sessions", sessionId);

    await mkdir(sessionDirectory, { recursive: true });

    const eventsPath = join(sessionDirectory, "events.jsonl");

    sessionLogger = new SessionLogger(eventsPath);

    sessionEvents = await loadSessionEvents(eventsPath, sessionId);

    const codingBudget = new CodingBudget(
      join(sessionDirectory, "coding-budget.json"),
    );

    await codingBudget.initialize();

    startedAt = state.startedAt;
    startedAtMs = Date.parse(state.startedAt);
    endsAt = Date.parse(state.endsAt);
    cycleNumber = state.cycleNumber;

    if (
      !Number.isFinite(startedAtMs) ||
      !Number.isFinite(endsAt) ||
      endsAt <= startedAtMs
    ) {
      throw new Error("Persisted session timestamps are invalid.");
    }

    ledger = new TaskLedger(
      join(storageDirectory, "task-ledger.json"),
    );

    await ledger.initialize();

    await recordEvent(
      initialization.resumed ? "session_resumed" : "session_started",
      {
        repository: `${config.githubOwner}/${config.githubRepo}`,
        durationMs: state.durationMs,
        plannedEndAt: state.endsAt,
        scanIntervalMs: config.scanIntervalMs,
        resumed: initialization.resumed,
      },
    );

    console.log("\n=== DevNight Supervisor ===");
    console.log(`Session: ${sessionId}`);
    console.log(
      initialization.resumed
        ? "Mode: Resumed session"
        : "Mode: New session",
    );
    console.log(`Original start: ${startedAt}`);
    console.log(`Planned end: ${state.endsAt}`);
    console.log(`Scan interval: ${config.scanIntervalMs / 1000} seconds`);
    console.log(`Coding attempts remaining: ${codingBudget.remainingAttempts}`);
    console.log(`Repository: ${config.githubOwner}/${config.githubRepo}`);

    while (!shutdown.signal.aborted && Date.now() < endsAt) {
      if (codingBudget.remainingAttempts <= 0) {
        stopReason = "coding_budget_exhausted";
        console.log("Session coding-attempt budget exhausted. No new cycle will start.");
        break;
      }

      cycleNumber += 1;

      const cycleStartedAt = new Date().toISOString();

      await sessionState.recordCycleStarted();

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
          codingBudget,
        );

        if (status === "waiting" || status === "stopped") {
          if (!shutdown.signal.aborted) {
            throw new Error(
              `Unexpected ${status} cycle without a shutdown request.`,
            );
          }

          break;
        }

        await sessionState.recordCycleSuccess();

        await recordEvent("cycle_completed", {
          cycleNumber,
          status,
          startedAt: cycleStartedAt,
          endedAt: new Date().toISOString(),
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : String(error);

        await sessionState.recordCycleFailure();

        await recordEvent("cycle_failed", {
          cycleNumber,
          error: message,
          endedAt: new Date().toISOString(),
        });

        console.error(`Cycle ${cycleNumber} failed: ${message}`);

        if (shutdown.signal.aborted) {
          break;
        }

        const currentState = sessionState.getState();

        if (
          currentState.consecutiveFailures >=
          MAX_CONSECUTIVE_CYCLE_FAILURES
        ) {
          stopReason = "consecutive_failures";

          console.error(
            `Circuit breaker opened after ${MAX_CONSECUTIVE_CYCLE_FAILURES} consecutive failures.`,
          );

          break;
        }
      }

      if (codingBudget.remainingAttempts <= 0) {
        stopReason = "coding_budget_exhausted";

        console.log("Session coding-attempt budget exhausted.");
        break;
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

    if (
      !shutdown.signal.aborted &&
      stopReason === undefined &&
      Date.now() >= endsAt
    ) {
      stopReason = "duration_elapsed";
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
      if (
        sessionState &&
        startedAt !== undefined &&
        startedAtMs !== undefined &&
        endsAt !== undefined &&
        sessionDirectory
      ) {
        const completedAt = new Date().toISOString();

        const reason =
          stopReason ??
          (sessionFailure !== undefined
            ? "fatal_error"
            : shutdown.signal.aborted
              ? "graceful_shutdown"
              : "duration_elapsed");

        const stoppedEvent: SessionEvent = {
          event: "session_stopped",
          sessionId,
          timestamp: completedAt,
          reason,
          endedAt: completedAt,
          elapsedMs: Date.now() - startedAtMs,
          cyclesStarted: cycleNumber,
        };

        const lastResumeIndex = sessionEvents.reduce(
          (latest, event, index) =>
            event.event === "session_resumed" ? index : latest,
          -1,
        );

        const existingStoppedEvent = sessionEvents
          .slice(lastResumeIndex + 1)
          .find((event) => event.event === "session_stopped");

        if (!existingStoppedEvent) {
          sessionEvents.push(stoppedEvent);

          try {
            await Promise.all([
              logger.log("session_stopped", sessionId, {
                reason,
                endedAt: completedAt,
                elapsedMs: stoppedEvent.elapsedMs,
                cyclesStarted: cycleNumber,
              }),
              sessionLogger?.log("session_stopped", sessionId, {
                reason,
                endedAt: completedAt,
                elapsedMs: stoppedEvent.elapsedMs,
                cyclesStarted: cycleNumber,
              }),
            ]);
          } catch (error) {
            console.error("Could not log session stop:", error);
          }
        }

        const finalReason =
          typeof existingStoppedEvent?.reason === "string"
            ? existingStoppedEvent.reason
            : reason;

        const sessionTasks = (ledger?.getEntries() ?? []).filter(
          (task) =>
            task.updatedAt >= startedAt! &&
            task.updatedAt <= completedAt,
        );

        const report = generateSessionReport({
          sessionId,
          repository: `${config.githubOwner}/${config.githubRepo}`,
          startedAt,
          completedAt,
          reason: finalReason,
          events: sessionEvents,
          tasks: sessionTasks,
        });

        const results = await Promise.allSettled([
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

        const failedWrites = results.filter(
          (result) => result.status === "rejected",
        );

        if (failedWrites.length > 0) {
          for (const result of failedWrites) {
            if (result.status === "rejected") {
              console.error(
                "Session report could not be written:",
                result.reason,
              );
            }
          }

          sessionFailure ??= new Error(
            "Session report generation was incomplete; session remains resumable.",
          );
        } else {
          // Mark completed only after both report files have been written.
          await sessionState.complete(reason);

          console.log("\n=== DevNight Session Ended ===");
          console.log(`Cycles started: ${cycleNumber}`);
          console.log(`Tasks updated during this session: ${report.summary.total}`);
          console.log(`Tasks completed: ${report.summary.completed}`);
          console.log(`Tasks awaiting approval: ${report.summary.awaitingApproval}`);
          console.log(`Session report: ${sessionDirectory}`);
        }
      }
    } catch (error) {
      console.error("Session finalization failed:", error);
      sessionFailure ??= error;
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
