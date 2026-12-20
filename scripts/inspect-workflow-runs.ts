import { FileWorkflowRunStore } from "@future-agi/omega-core";

const store = new FileWorkflowRunStore("./runs/workflow-runs.json");
const records = await store.list();

console.log("Workflow records:", records.length);

for (const record of records) {
  console.log({
    id: record.id,
    status: record.status,
    workflowId: record.workflowId,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    metadata: record.metadata,
    checkpointCount: record.run.checkpoints.length,
    completedSteps: record.run.steps.map((step) => step.nodeId),
  });
}
