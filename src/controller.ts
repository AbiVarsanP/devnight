import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { resumeEligibleWorkflows } from "./storage/recovery-executor.js";
import type { CodingBudget } from "./storage/coding-budget.js";
import type { DevNightConfig } from "./config/env.js";
import { createDevNightTools } from "./workflows/devnight-tools.js";
import { createDevNightWorkflow } from "./workflows/devnight-workflow.js";
import { TaskLedger } from "./storage/task-ledger.js";
import { acquireProcessLock } from "./storage/process-lock.js";
import { createDevNightRuntime } from "./storage/omega-storage.js";

export async function runMaintenanceCycleLocked(
  config: DevNightConfig,
  ledger: TaskLedger,
  storageDirectory = "./runs",
  drain?: AbortSignal,
  codingBudget?: CodingBudget,
): Promise<"succeeded" | "waiting" | "stopped"> {
  if (!codingBudget) {
    throw new Error("Coding budget is required for every maintenance cycle.");
  }
  await mkdir(join(storageDirectory, "journals"), {
    recursive: true,
  });
  console.log("\n=== DevNight Recovery Check ===");

  await resumeEligibleWorkflows(
    config,
    storageDirectory,
    createDevNightTools(config, ledger, codingBudget),
    drain,
  );

  console.log("Recovery check completed.");
  if (drain?.aborted) {
    console.log("Shutdown requested; skipping new maintenance cycle.");
    return "stopped";
  }

  console.log("\n=== DevNight Maintenance Cycle ===");
  console.log(`Repository: ${config.githubOwner}/${config.githubRepo}`);
  console.log(`Ledger entries: ${ledger.getEntries().length}`);

  const cycleId = randomUUID();

  const journalPath = join(
    storageDirectory,
    "journals",
    `${cycleId}.json`,
  );

  const tools = createDevNightTools(config, ledger, codingBudget);
  const workflow = createDevNightWorkflow(config, tools);

  const runtime = createDevNightRuntime(
    cycleId,
    storageDirectory,
    journalPath,
  );

  console.log(`Cycle ID: ${cycleId}`);
  console.log("Starting maintenance workflow...");

  const result = await runtime.app.runWorkflow(
    workflow,
    {
      projectName: `${config.githubOwner}/${config.githubRepo}`,
      startedAt: new Date().toISOString(),
      recoveryEvents: [],
    },
    {
      checkpointer: runtime.checkpointer,
      metadata: {
        devnightCycleId: cycleId,
      },
      ...(drain ? { drain } : {}),
    },
  );

  console.log("\n=== Maintenance Cycle Result ===");
  console.log(`Status: ${result.status}`);
  console.log(`Cycle ID: ${cycleId}`);

  if (result.status === "failed") {
    throw new Error(`Maintenance cycle ${cycleId} failed.`);
  }

  if (result.status === "waiting") {
    console.log("Workflow is waiting with a persisted checkpoint.");
    return "waiting";
  }
  return "succeeded";
}

export async function runMaintenanceCycle(
  config: DevNightConfig,
): Promise<void> {
  const storageDirectory = "./runs";
  const lock = await acquireProcessLock(
    join(storageDirectory, "controller.lock"),
  );

  try {
    const ledger = new TaskLedger(
      join(storageDirectory, "task-ledger.json"),
    );

    await ledger.initialize();

    await runMaintenanceCycleLocked(
      config,
      ledger,
      storageDirectory,
    );
  } finally {
    await lock.release();
    console.log("Controller lock released.");
  }
}
