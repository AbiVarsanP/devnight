import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import {
  createOmega,
  defineWorkflow,
  inputStep,
  toolStep,
  FileWorkflowRunStore,
  FileOmegaDurableTaskJournalStore,
  createWorkflowCheckpointer,
  workflowRunCheckpoint,
  workflowRunCheckpointsThrough,
  claimWaitingWorkflowRun,
  saveClaimedWorkflowRun,
  continueWorkflowRunRecord,
} from "@future-agi/omega-core";

const STORE_PATH = "./runs/recovery-isolated/store.json";
const EVENTS_PATH = "./runs/recovery-isolated/events.jsonl";
const THREAD_ID = "devnight-recovery-demo";

const store = new FileWorkflowRunStore(STORE_PATH);
const checkpointer = createWorkflowCheckpointer({
  store,
  durability: "sync",
});

function recordEvent(event) {
  appendFileSync(EVENTS_PATH, JSON.stringify({
    event,
    timestamp: new Date().toISOString(),
  }) + "\n");
}

const scoutTool = {
  name: "devnight_scout",
  description: "Record a deterministic repository scouting event.",
  inputSchema: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  execute() {
    recordEvent("SCOUT_EXECUTED");
    return { status: "scouted", task: "recovery-test" };
  },
};

const reporterTool = {
  name: "devnight_reporter",
  description: "Record a deterministic morning report event.",
  inputSchema: {
    type: "object",
    properties: {},
    additionalProperties: false,
  },
  execute(input) {
    recordEvent("REPORT_EXECUTED");
    return { status: "reported", previous: input };
  },
};

const workflow = defineWorkflow({
  name: "devnight-recovery-test",
  description: "Deterministic two-step checkpoint and recovery test.",
  steps: [
    inputStep("input"),
    toolStep("scout", scoutTool, { arguments: {} }),
    toolStep("reporter", reporterTool, { arguments: {} }),
  ],
});

const app = createOmega({
  journal: {
    store: new FileOmegaDurableTaskJournalStore("./runs/recovery-isolated/journal.json"),
    runId: THREAD_ID,
  },
});

const mode = process.argv[2];

if (mode === "first" || mode === "crash") {
  if (existsSync(EVENTS_PATH)) writeFileSync(EVENTS_PATH, "");

  const result = await app.runWorkflow(
    workflow,
    { target: "local-test-repository" },
    {
      threadId: THREAD_ID,
      checkpointer,
      breakpoints: { after: ["scout"] },
    },
  );

  console.log("FIRST PROCESS RESULT");
  console.log("Run ID:", result.id);
  console.log("Status:", result.status);
  console.log("Steps:", result.steps.map((step) => step.nodeId));

  if (result.status !== "waiting") {
    throw new Error("Expected workflow to pause at the Scout checkpoint.");
  }

  if (mode === "crash") {
    console.log("CHECKPOINT PERSISTED");
    console.log("Simulating abrupt process termination.");
    process.exit(86);
  }

  const record = await store.get(result.id);
  if (!record) throw new Error("Persisted workflow record not found.");

  console.log("Persisted record:", record.id);
  console.log("Checkpoint count:", record.run.checkpoints.length);
} else if (mode === "resume") {
  const records = await store.list();
  const waiting = records.filter((record) => record.status === "waiting");

  if (waiting.length !== 1) {
    throw new Error(`Expected one waiting run; found ${waiting.length}.`);
  }

  const initialRecord = waiting[0];

  const claim = await claimWaitingWorkflowRun(
    store,
    initialRecord.id,
    { source: "devnight-recovery-test" },
  );

  try {
    const record = claim.record;
    const checkpoint = workflowRunCheckpoint(record, "latest");

    if (!checkpoint) throw new Error("No resumable checkpoint found.");

    const resumed = await app.resumeWorkflow(
      workflow,
      record.input.input,
      {
        checkpoint,
        previousSteps: record.run.steps,
        previousCheckpoints: workflowRunCheckpointsThrough(record, checkpoint),
      },
    );

    const continuation = continueWorkflowRunRecord({
      record,
      workflow: workflow.workflow,
      input: record.input,
      run: resumed,
      checkpointId: checkpoint.id,
      source: "devnight-recovery-test",
    });

    const saved = await saveClaimedWorkflowRun(
      store,
      continuation,
      claim.claimId,
    );

    console.log("RECOVERY RESULT");
    console.log("Durable Run ID:", saved.id);
    console.log("Status:", saved.status);
    console.log("Steps:", saved.run.steps.map((step) => step.nodeId));
  } catch (error) {
    console.error("Recovery failed:", error);
    throw error;
  }
} else if (mode === "events") {
  if (existsSync(EVENTS_PATH)) {
    console.log(readFileSync(EVENTS_PATH, "utf8"));
  } else {
    console.log("No events recorded yet.");
  }
} else {
  throw new Error("Usage: node tests/recovery/recovery-isolated.mjs first|crash|resume|events");
}
