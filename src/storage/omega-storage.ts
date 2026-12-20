import { join } from "node:path";

import {
  createOmega,
  createWorkflowCheckpointer,
  FileOmegaDurableTaskJournalStore,
  FileWorkflowRunStore,
} from "@future-agi/omega-core";

export function createDevNightRuntime(
  runId: string,
  storageDirectory = "./runs",
  journalFilePath?: string,
) {
  if (!runId.trim()) {
    throw new Error("A stable runId is required for durable journaling.");
  }

  const runStore = new FileWorkflowRunStore(
    join(storageDirectory, "workflow-runs.json"),
  );

  const journalStore = new FileOmegaDurableTaskJournalStore(
    journalFilePath ?? join(storageDirectory, "tool-journal.json"),
  );

  const checkpointer = createWorkflowCheckpointer({
    store: runStore,
    durability: "sync",
  });

  const app = createOmega({
    journal: {
      store: journalStore,
      runId,
    },
  });

  return {
    app,
    runStore,
    journalStore,
    checkpointer,
  };
}
