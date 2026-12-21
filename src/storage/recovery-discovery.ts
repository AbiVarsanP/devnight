import { join } from "node:path";

import {
  FileOmegaDurableTaskJournalStore,
  FileWorkflowRunStore,
} from "@future-agi/omega-core";

import type { DevNightConfig } from "../config/env.js";

import {
  assessWorkflowRun,
  type RecoveryAssessment,
} from "./workflow-recovery.js";


export async function discoverRecoveries(
  config: DevNightConfig,
  storageDirectory = "./runs",
  signal?: AbortSignal,
): Promise<RecoveryAssessment[]> {
  if (signal?.aborted) {
    return [];
  }

  const runStore = new FileWorkflowRunStore(
    join(storageDirectory, "workflow-runs.json"),
  );

  const records = await runStore.list();

  if (signal?.aborted) {
    return [];
  }

  const assessments: RecoveryAssessment[] = [];

  for (const record of records) {
    if (signal?.aborted) {
      break;
    }

    if (
      record.workflowId !== "devnight-maintenance" ||
      record.input.metadata?.devnightCycleId === undefined
    ) {
      continue;
    }

    const cycleId = record.input.metadata.devnightCycleId;

    if (typeof cycleId !== "string" || !cycleId.trim()) {
      continue;
    }

    const journal = new FileOmegaDurableTaskJournalStore(
      join(
        storageDirectory,
        "journals",
        `${cycleId}.json`,
      ),
    );

    const assessment = await assessWorkflowRun(
      record,
      journal,
      {
        owner: config.githubOwner,
        repo: config.githubRepo,
      },
    );

    if (signal?.aborted) {
      break;
    }

    if (assessment.decision !== "IGNORE") {
      assessments.push(assessment);
    }
  }

  return assessments;
}
