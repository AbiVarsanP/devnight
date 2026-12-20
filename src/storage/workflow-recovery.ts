import type {
  WorkflowRunRecord,
} from "@future-agi/omega-core";

import type {
  OmegaDurableTaskJournalStore,
  OmegaDurableTaskJournalRecord,
} from "@future-agi/omega-core";

export type RecoveryDecision =
  | "RESUME_CANDIDATE"
  | "HUMAN_REVIEW"
  | "IGNORE";

export interface RecoveryAssessment {
  runId: string;
  cycleId: string;
  decision: RecoveryDecision;
  reason: string;
  codingJournalRecords: OmegaDurableTaskJournalRecord[];
}

export interface RecoveryTarget {
  owner: string;
  repo: string;
}

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value);
}

function matchesRepository(
  record: WorkflowRunRecord,
  target: RecoveryTarget,
): boolean {
  const input = record.input.input;

  if (!isObject(input)) return false;

  return input.projectName ===
    `${target.owner}/${target.repo}`;
}

export async function assessWorkflowRun(
  record: WorkflowRunRecord,
  journal: OmegaDurableTaskJournalStore,
  target: RecoveryTarget,
): Promise<RecoveryAssessment> {
  const cycleId = record.input.metadata?.devnightCycleId;

  const ignored = (
    reason: string,
  ): RecoveryAssessment => ({
    runId: record.id,
    cycleId: typeof cycleId === "string" ? cycleId : "",
    decision: "IGNORE",
    reason,
    codingJournalRecords: [],
  });

  if (record.workflowId !== "devnight-maintenance") {
    return ignored("Not a DevNight maintenance workflow.");
  }

  if (
    typeof cycleId !== "string" ||
    cycleId.trim().length === 0
  ) {
    return ignored("Missing DevNight cycle identifier.");
  }

  if (!matchesRepository(record, target)) {
    return ignored("Run belongs to a different repository.");
  }

  if (record.status === "succeeded") {
    return ignored("Workflow already succeeded.");
  }

  if (record.status === "refused") {
    return {
      runId: record.id,
      cycleId,
      decision: "HUMAN_REVIEW",
      reason: "Omega refused this workflow.",
      codingJournalRecords: [],
    };
  }

  const codingJournalRecords = (
    await journal.list({ taskId: cycleId })
  ).filter(
    (entry) =>
      entry.metadata?.workflowNodeId === "code",
  );

  const uncertainCoding = codingJournalRecords.some(
    (entry) =>
      entry.status === "started" ||
      entry.status === "failed" ||
      entry.status === "compensated",
  );

  if (uncertainCoding) {
    return {
      runId: record.id,
      cycleId,
      decision: "HUMAN_REVIEW",
      reason:
        "Coding Agent journal contains a started or failed operation. External effects may be uncertain.",
      codingJournalRecords,
    };
  }

  if (record.status === "failed") {
    return {
      runId: record.id,
      cycleId,
      decision: "HUMAN_REVIEW",
      reason:
        "Failed workflow requires inspection before recovery.",
      codingJournalRecords,
    };
  }

  if (record.status === "waiting") {
    return {
      runId: record.id,
      cycleId,
      decision: "RESUME_CANDIDATE",
      reason:
        "Waiting DevNight workflow has no uncertain Coding Agent journal entry.",
      codingJournalRecords,
    };
  }

  return ignored("Unsupported workflow status.");
}
