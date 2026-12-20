import { FileWorkflowRunStore } from "@future-agi/omega-core";

const store = new FileWorkflowRunStore("./runs/workflow-runs.json");

const records = await store.list();

console.log("Total production records:", records.length);

for (const record of records) {
  console.log({
    id: record.id,
    status: record.status,
    workflowId: record.workflowId,
    metadata: record.metadata,
    input: record.input,
    updatedAt: record.updatedAt,
  });
}
