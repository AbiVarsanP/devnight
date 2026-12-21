
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import {
  FileWorkflowRunStore,
  type JsonObject,
  type ToolDefinition,
} from "@future-agi/omega-core";

import type { DevNightConfig } from "../../src/config/env.js";
import { createDevNightRuntime } from "../../src/storage/omega-storage.js";
import { resumeEligibleWorkflows } from "../../src/storage/recovery-executor.js";
import { createDevNightWorkflow } from "../../src/workflows/devnight-workflow.js";

const RUN_ID = "devnight-executor-recovery-test";
const STORAGE_DIR = "./runs/devnight-executor-recovery-diagnostic-2";
const JOURNAL_PATH = join(STORAGE_DIR, "journals", `${RUN_ID}.json`);
const EVENTS_PATH = join(STORAGE_DIR, "events.jsonl");

const config: DevNightConfig = {
  githubOwner: "AbiVarsanP",
  githubRepo: "devnight-playground",
  workspacePath: process.cwd(),
  scanIntervalMs: 300_000,
};

mkdirSync(join(STORAGE_DIR, "journals"), { recursive: true });

function recordEvent(event: string) {
  appendFileSync(
    EVENTS_PATH,
    `${JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
    })}\n`,
  );
}

function readEvents(): string[] {
  if (!existsSync(EVENTS_PATH)) return [];

  return readFileSync(EVENTS_PATH, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line).event as string);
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
const workflow = createDevNightWorkflow(config, tools);
const runtime = createDevNightRuntime(RUN_ID, STORAGE_DIR, JOURNAL_PATH);
const mode = process.argv[2];

if (mode === "first") {
  // Reset only this isolated test's evidence.
  writeFileSync(EVENTS_PATH, "");

  const result = await runtime.app.runWorkflow(
    workflow,
    {
      projectName: `${config.githubOwner}/${config.githubRepo}`,
      startedAt: new Date().toISOString(),
      recoveryEvents: [],
    },
    {
      threadId: RUN_ID,
      checkpointer: runtime.checkpointer,
      metadata: {
        devnightCycleId: RUN_ID,
      },
      breakpoints: {
        after: ["scout"],
      },
    },
  );

  console.log("FIRST PROCESS");
  console.log("Run ID:", result.id);
  console.log("Status:", result.status);
  console.log("Steps:", result.steps.map((step) => step.nodeId));

  if (result.status !== "waiting") {
    throw new Error("Expected workflow to pause after Scout.");
  }

  const store = new FileWorkflowRunStore(
    join(STORAGE_DIR, "workflow-runs.json"),
  );

  const saved = await store.get(result.id);

  console.log("Returned status:", result.status);
  console.log("Persisted status:", saved?.status);
  console.log(
    "Persisted checkpoint statuses:",
    saved?.run.checkpoints.map((checkpoint) => checkpoint.status),
  );

  if (!saved) {
    throw new Error("Persisted workflow record not found.");
  }

  if (saved.workflowId !== "devnight-maintenance") {
    throw new Error(`Unexpected workflow ID: ${saved.workflowId}`);
  }

  if (saved.input.metadata?.devnightCycleId !== RUN_ID) {
    throw new Error("DevNight cycle metadata was not persisted.");
  }

  if (
    saved.input.input.projectName !==
    `${config.githubOwner}/${config.githubRepo}`
  ) {
    throw new Error("Target repository metadata does not match.");
  }

  console.log("Persisted checkpoint count:", saved.run.checkpoints.length);
  console.log(
    "Scout event count:",
    readEvents().filter((event) => event === "devnight_repository_scout").length,
  );
  console.log("CHECKPOINT PERSISTED");
  console.log("Terminate this process before running resume mode.");

} else if (mode === "resume") {
  console.log("SECOND PROCESS");
  console.log("Calling production recovery executor...");

  await resumeEligibleWorkflows(config, STORAGE_DIR, tools);

  const store = new FileWorkflowRunStore(
    join(STORAGE_DIR, "workflow-runs.json"),
  );

  const records = await store.list();
  const saved = records.find(
    (record) => record.input.metadata?.devnightCycleId === RUN_ID,
  );

  if (!saved) {
    throw new Error("Recovered workflow record was not found.");
  }

  console.log("Run ID:", saved.id);
  console.log("Final status:", saved.status);
  console.log("Steps:", saved.run.steps.map((step) => step.nodeId));

  if (saved.status !== "succeeded") {
    throw new Error(`Expected succeeded; received ${saved.status}.`);
  }

  const events = readEvents();
  const scoutCount = events.filter(
    (event) => event === "devnight_repository_scout",
  ).length;

  console.log("Total tool events:", events.length);
  console.log("Scout execution count:", scoutCount);

  if (scoutCount !== 1) {
    throw new Error(`Expected Scout once; observed ${scoutCount}.`);
  }

  console.log("PASS: Production recovery executor resumed successfully.");
  console.log("PASS: Scout was not executed again.");

} else if (mode === "events") {
  console.log(readFileSync(EVENTS_PATH, "utf8"));

} else {
  throw new Error(
    "Usage: npx tsx tests/recovery/devnight-executor-recovery-test.ts first|resume|events",
  );
}
