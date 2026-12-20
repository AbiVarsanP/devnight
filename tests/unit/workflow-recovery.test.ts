import { describe, expect, it, vi } from "vitest";

import type {
  WorkflowRunRecord,
  OmegaDurableTaskJournalStore,
} from "@future-agi/omega-core";

import {
  assessWorkflowRun,
} from "../../src/storage/workflow-recovery.js";

const target = {
  owner: "AbiVarsanP",
  repo: "devnight-playground",
};

function createRecord(
  overrides: Record<string, unknown> = {},
): WorkflowRunRecord {
  return {
    id: "run-123",
    workflowId: "devnight-maintenance",
    status: "waiting",
    input: {
      input: {
        projectName: "AbiVarsanP/devnight-playground",
      },
      metadata: {
        devnightCycleId: "cycle-123",
      },
    },
    ...overrides,
  } as unknown as WorkflowRunRecord;
}

function createJournal(entries: Record<string, unknown>[] = []) {
  return {
    list: vi.fn(async () => entries),
  } as unknown as OmegaDurableTaskJournalStore;
}

function codingEntry(status: string) {
  return {
    taskId: "cycle-123",
    stepId: "tool-node-test",
    idempotencyKey: "key-123",
    epochId: "runtime",
    stepKind: "activity",
    status,
    metadata: {
      workflowNodeId: "code",
    },
  };
}

describe("Workflow recovery classifier", () => {
  it("ignores workflows that are not DevNight", async () => {
    const record = createRecord({
      input: {
        input: {
          projectName: "someone/another-repo",
        },
        metadata: {
          devnightCycleId: "cycle-123",
        },
      },
    });

    const result = await assessWorkflowRun(
      record,
      createJournal(),
      target,
    );

    expect(result.decision).toBe("IGNORE");
  });

  it("ignores runs belonging to another repository", async () => {
    const record = createRecord({
      input: {
        input: {
          projectName: "someone/another-repo",
        },
        metadata: {
          devnightCycleId: "cycle-123",
        },
      },
    });

    const result = await assessWorkflowRun(
      record,
      createJournal(),
      target,
    );

    expect(result.decision).toBe("IGNORE");
    expect(result.reason).toContain("different repository");
  });

  it("marks a waiting run without coding journal entries as a resume candidate", async () => {
    const result = await assessWorkflowRun(
      createRecord(),
      createJournal(),
      target,
    );

    expect(result.decision).toBe("RESUME_CANDIDATE");
    expect(result.cycleId).toBe("cycle-123");
  });

  it.each(["started", "failed", "compensated"])(
    "requires human review when coding journal status is %s",
    async (status) => {
      const result = await assessWorkflowRun(
        createRecord(),
        createJournal([codingEntry(status)]),
        target,
      );

      expect(result.decision).toBe("HUMAN_REVIEW");
      expect(result.codingJournalRecords).toHaveLength(1);
    },
  );

  it("ignores an already succeeded workflow", async () => {
    const result = await assessWorkflowRun(
      createRecord({ status: "succeeded" }),
      createJournal(),
      target,
    );

    expect(result.decision).toBe("IGNORE");
  });

  it("requires human review for failed workflows", async () => {
    const result = await assessWorkflowRun(
      createRecord({ status: "failed" }),
      createJournal(),
      target,
    );

    expect(result.decision).toBe("HUMAN_REVIEW");
  });
});
