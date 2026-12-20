import { FileWorkflowRunStore } from "@future-agi/omega-core";

const store = new FileWorkflowRunStore(
  "./runs/devnight-recovery/workflow-runs.json",
);

const records = await store.list();

console.log("Recovery records:", records.length);

for (const record of records) {
  console.log({
    id: record.id,
    status: record.status,
    workflowId: record.workflowId,
    metadata: record.metadata,
    input: record.input,
    checkpointCount: record.run.checkpoints.length,
    checkpointIds: record.run.checkpoints.map((item) => item.id),
    completedSteps: record.run.steps.map((step) => step.nodeId),
  });
}
