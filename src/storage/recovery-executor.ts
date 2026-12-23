import { join } from "node:path";

import {
  claimWaitingWorkflowRun,
  continueWorkflowRunRecord,
  releaseWorkflowRunClaim,
  workflowRunCheckpoint,
  workflowRunCheckpointsThrough,
  saveClaimedWorkflowRun,
  FileOmegaDurableTaskJournalStore,
  FileWorkflowRunStore,
} from "@future-agi/omega-core";

import type { DevNightConfig } from "../config/env.js";
import { createDevNightTools } from "../workflows/devnight-tools.js";
import { createDevNightWorkflow } from "../workflows/devnight-workflow.js";
import { createDevNightRuntime } from "./omega-storage.js";
import { discoverRecoveries } from "./recovery-discovery.js";

export async function resumeEligibleWorkflows(
  config: DevNightConfig,
  storageDirectory = "./runs",
  toolsOverride?: ReturnType<typeof createDevNightTools>,
  signal?: AbortSignal,
): Promise<void> {
  if (signal?.aborted) return;

  const assessments = await discoverRecoveries(
    config,
    storageDirectory,
    signal,
  );

  if (signal?.aborted) return;

  const candidates = assessments.filter(
    (assessment) => assessment.decision === "RESUME_CANDIDATE",
  );

  if (candidates.length === 0) {
    console.log("No eligible workflows to resume.");
    return;
  }

  const runStore = new FileWorkflowRunStore(
    join(storageDirectory, "workflow-runs.json"),
  );

  const tools = toolsOverride ?? createDevNightTools(config);
  const workflow = createDevNightWorkflow(config, tools);

  for (const assessment of candidates) {
    if (signal?.aborted) return;
    console.log(`Recovering workflow: ${assessment.runId}`);
    console.log(`Cycle ID: ${assessment.cycleId}`);

    const journalPath = join(
      storageDirectory,
      "journals",
      `${assessment.cycleId}.json`,
    );

    const journalStore = new FileOmegaDurableTaskJournalStore(
      journalPath,
    );

    // Recheck the journal immediately before claiming and resuming.
    const codingEntries = (
      await journalStore.list({ taskId: assessment.cycleId })
    ).filter(
      (entry) => entry.metadata?.workflowNodeId === "code",
    );

    if (
      codingEntries.some(
        (entry) =>
          entry.status === "started" ||
          entry.status === "failed" ||
          entry.status === "compensated",
      )
    ) {
      console.error(
        `Skipping ${assessment.runId}: coding operation needs human review.`,
      );
      continue;
    }
    if (signal?.aborted) return;

    const runtime = createDevNightRuntime(
      assessment.cycleId,
      storageDirectory,
      journalPath,
    );

    if (signal?.aborted) return;

    const claim = await claimWaitingWorkflowRun(
      runStore,
      assessment.runId,
      { source: "devnight-recovery" },
    );

    if (signal?.aborted) {
      await releaseWorkflowRunClaim(
        runStore,
        assessment.runId,
        claim.claimId,
      );
      return;
    }

    try {
      const checkpoint = workflowRunCheckpoint(
        claim.record,
        "latest",
      );

      if (!checkpoint) {
        throw new Error("No resumable checkpoint found.");
      }

      const resumed = await runtime.app.resumeWorkflow(
        workflow,
        claim.record.input.input,
        {
          checkpoint,
          previousSteps: claim.record.run.steps,
          previousCheckpoints: workflowRunCheckpointsThrough(
            claim.record,
            checkpoint,
          ),
          ...(signal ? { drain: signal } : {}),
        },
      );

      const continuation = continueWorkflowRunRecord({
        record: claim.record,
        workflow: workflow.workflow,
        input: claim.record.input,
        run: resumed,
        checkpointId: checkpoint.id,
        source: "devnight-recovery",
        metadata: {
          recoveryResumedAt: new Date().toISOString(),
        },
      });

      const saved = await saveClaimedWorkflowRun(
        runStore,
        continuation,
        claim.claimId,
      );

      console.log(`Recovery status: ${saved.status}`);

      if (saved.status === "failed" || saved.status === "refused") {
        console.error(
          `Workflow ${saved.id} needs human inspection.`,
        );
      }
    } catch (error) {
      await releaseWorkflowRunClaim(
        runStore,
        assessment.runId,
        claim.claimId,
      );

      throw error;
    }
  }
}
