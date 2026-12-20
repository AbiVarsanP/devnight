import {
  FileWorkflowRunStore,
  workflowRunCheckpoint,
} from "@future-agi/omega-core";

const store = new FileWorkflowRunStore("./runs/workflow-runs.json");
const records = await store.list();

console.log("Record count:", records.length);

const sample = {
  metadata: { devnightCycleId: "inspection-only" },
  input: {
    projectName: "inspection/repo",
    startedAt: new Date().toISOString(),
    recoveryEvents: [],
  },
};

console.log("Expected cycle metadata:", sample.metadata);
console.log("Checkpoint helper:", typeof workflowRunCheckpoint);

for (const record of records) {
  console.log({
    id: record.id,
    status: record.status,
    metadata: record.metadata,
    input: record.input,
    checkpointCount: record.run.checkpoints.length,
  });
}
