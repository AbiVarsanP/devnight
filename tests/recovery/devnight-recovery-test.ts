
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";

import {
  claimWaitingWorkflowRun,
  continueWorkflowRunRecord,
  forceReleaseWorkflowRunClaim,
  saveClaimedWorkflowRun,
  workflowRunCheckpoint,
  workflowRunCheckpointsThrough,
  type JsonObject,
  type ToolDefinition,
} from "@future-agi/omega-core";

import type { DevNightConfig } from "../../src/config/env.js";
import { createDevNightWorkflow } from "../../src/workflows/devnight-workflow.js";
import { createDevNightRuntime } from "../../src/storage/omega-storage.js";

const RUN_ID = "devnight-full-recovery-test";
const STORAGE_DIR = "./runs/devnight-recovery";
const EVENTS_PATH = `${STORAGE_DIR}/events.jsonl`;

mkdirSync(STORAGE_DIR, { recursive: true });

function recordEvent(event: string) {
  appendFileSync(
    EVENTS_PATH,
    JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
    }) + "\n",
  );
}

function createMockTools() {
  const task: JsonObject = {
    id: "issue-1",
    taskId: "github:issue-1",
    source: "github",
    title: "Improve README",
    description: "Documentation-only maintenance.",
    severity: "low",
    state: "open",
    decision: "AUTO_FIX",
    score: 25,
  };

  function mockTool(
    name: string,
    handler: (input: JsonObject) => JsonObject,
  ): ToolDefinition<JsonObject, JsonObject> {
    return {
      name,
      description: `Recovery test tool: ${name}`,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: true,
      },
      execute(input) {
        recordEvent(name);
        return handler(input);
      },
    };
  }

  return {
    scoutTool: mockTool("devnight_repository_scout", () => ({
      tasks: [task],
    })),

    prioritizerTool: mockTool("devnight_task_prioritizer", (input) => ({
      tasks: input.tasks as JsonObject[],
    })),

    selectorTool: mockTool("devnight_task_selector", () => ({
      selection: {
        selectedTask: task,
        reviewTasks: [],
        rejectedTasks: [],
        skippedTasks: [],
      },
    })),

    codingTool: mockTool("devnight_coding_agent", () => ({
      task,
      status: "completed",
      summary: "Mock coding completed.",
    })),

    qualityTool: mockTool("devnight_quality_inspector", (input) => ({
      coding: input.coding,
      result: { status: "passed" },
      status: "passed",
    })),

    reportAssemblerTool: mockTool(
      "devnight_report_assembler",
      (input) => ({
        projectName: input.projectName,
        startedAt: input.startedAt,
        completedAt: new Date().toISOString(),
        recoveryEvents: input.recoveryEvents,
        selection: input.selection,
        coding: input.coding,
        quality: input.quality,
        tasks: [
          {
            task,
            status: "completed",
            summary: "Recovery test passed.",
          },
        ],
        qualityChecks: [{ status: "passed" }],
      }),
    ),

    reporterTool: mockTool("devnight_morning_reporter", (input) => ({
      markdown: "# DevNight Recovery Report",
      status: "completed",
      projectName: input.projectName,
    })),
  };
}

const tools = createMockTools();
const workflow = createDevNightWorkflow(
  {} as DevNightConfig,
  tools,
);

const runtime = createDevNightRuntime(RUN_ID, STORAGE_DIR);
const { app, runStore, checkpointer } = runtime;

const mode = process.argv[2];

if (mode === "first") {
  writeFileSync(EVENTS_PATH, "");

  const result = await app.runWorkflow(
    workflow,
    {
      projectName: "DevNight Recovery Test",
      startedAt: new Date().toISOString(),
      recoveryEvents: [],
    },
    {
      threadId: RUN_ID,
      checkpointer,
      breakpoints: { after: ["scout"] },
    },
  );

  console.log("FIRST PROCESS");
  console.log("Run ID:", result.id);
  console.log("Status:", result.status);
  console.log("Steps:", result.steps.map((step) => step.nodeId));

  if (result.status !== "waiting") {
    throw new Error("Expected workflow to pause after Scout.");
  }

  const saved = await runStore.get(result.id);

  if (!saved) {
    throw new Error("Persisted workflow record not found.");
  }

  console.log("Persisted checkpoint count:", saved.run.checkpoints.length);
  console.log("Scout event count:", readEvents().filter(
    (event) => event === "devnight_repository_scout",
  ).length);

} else if (mode === "resume") {
  const records = await runStore.list();
  const waiting = records.filter((record) => record.status === "waiting");

  if (waiting.length !== 1) {
    throw new Error(`Expected one waiting workflow; found ${waiting.length}.`);
  }

  const record = waiting[0];

  const claim = await claimWaitingWorkflowRun(
    runStore,
    record.id,
    { source: "devnight-full-recovery-test" },
  );

  try {
    const checkpoint = workflowRunCheckpoint(claim.record, "latest");

    if (!checkpoint) {
      throw new Error("No saved checkpoint found.");
    }

    const resumed = await app.resumeWorkflow(
      workflow,
      claim.record.input.input,
      {
        checkpoint,
        previousSteps: claim.record.run.steps,
        previousCheckpoints: workflowRunCheckpointsThrough(
          claim.record,
          checkpoint,
        ),
        checkpointer,
      },
    );

    const continuation = continueWorkflowRunRecord({
      record: claim.record,
      workflow: workflow.workflow,
      input: claim.record.input,
      run: resumed,
      checkpointId: checkpoint.id,
      source: "devnight-full-recovery-test",
    });

    const saved = await saveClaimedWorkflowRun(
      runStore,
      continuation,
      claim.claimId,
    );

    console.log("RESUMED PROCESS");
    console.log("Run ID:", saved.id);
    console.log("Status:", saved.status);
    console.log("Steps:", saved.run.steps.map((step) => step.nodeId));

    if (saved.status !== "succeeded") {
      throw new Error("Resumed workflow did not succeed.");
    }

    const events = readEvents();
    const scoutCount = events.filter(
      (event) => event === "devnight_repository_scout",
    ).length;

    console.log("Total tool events:", events.length);
    console.log("Scout execution count:", scoutCount);

    if (scoutCount !== 1) {
      throw new Error(`Expected Scout once; observed ${scoutCount} executions.`);
    }

  } catch (error) {
    await forceReleaseWorkflowRunClaim(runStore, record.id);
    throw error;
  }

} else if (mode === "events") {
  console.log(readFileSync(EVENTS_PATH, "utf8"));

} else {
  throw new Error(
    "Usage: npx tsx tests/recovery/devnight-recovery-test.ts first|resume|events",
  );
}

function readEvents(): string[] {
  if (!existsSync(EVENTS_PATH)) return [];

  return readFileSync(EVENTS_PATH, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line).event as string);
}
