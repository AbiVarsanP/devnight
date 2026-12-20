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
): Promise<RecoveryAssessment[]> {
  const runStore = new FileWorkflowRunStore(
    join(storageDirectory, "workflow-runs.json"),
  );

  const records = await runStore.list();

  const assessments: RecoveryAssessment[] = [];

  for (const record of records) {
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

    if (assessment.decision !== "IGNORE") {
      assessments.push(assessment);
    }
  }

  return assessments;
}
