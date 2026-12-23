import { selectMaintenanceTask } from "../agents/task-selector.js";
import type { TaskLedger } from "../storage/task-ledger.js";
import type {
  ToolDefinition,
  JsonObject,
  JsonValue,
} from "@future-agi/omega-core";
import type { TaskSelection } from "../agents/task-selector.js";
import type { DevNightConfig } from "../config/env.js";
import { scanRepository } from "../agents/repository-scout-agent.js";
import { prioritizeTasks } from "../agents/task-prioritizer.js";
import { executeCodingTask } from "../agents/coding-agent.js";
import { inspectQuality } from "../agents/quality-inspector.js";
import { generateMorningReport } from "../agents/morning-reporter.js";
import type { CodingBudget } from "../storage/coding-budget.js";
import type { MaintenanceTask } from "../tools/repository-scout.js";
import type { PrioritizedTask } from "../agents/task-prioritizer.js";
import type {
  TaskReport,
  RecoveryEvent,
  MorningReportInput,
} from "../agents/morning-reporter.js";
import type { QualityInspectorResult } from "../agents/quality-inspector.js";

function toJsonObject(value: unknown): JsonObject {
  const serialized = JSON.stringify(value);

  if (serialized === undefined) {
    throw new Error("Tool result could not be serialized.");
  }

  return JSON.parse(serialized) as JsonObject;
}

function requireArray<T>(
  value: JsonValue | undefined,
  label: string,
): T[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array.`);
  }

  return value as unknown as T[];
}

function requireObject<T>(
  value: JsonValue | undefined,
  label: string,
): T {
  if (
    value === null ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    throw new Error(`${label} must be an object.`);
  }

  return value as T;
}

const emptySchema = {
  type: "object",
  properties: {},
  additionalProperties: false,
};

const tasksSchema = {
  type: "object",
  properties: {
    tasks: {
      type: "array",
      items: { type: "object" },
    },
  },
  required: ["tasks"],
  additionalProperties: false,
};

const codingSchema = {
  type: "object",
  properties: {
    selection: {
      type: "object",
      properties: {
        selectedTask: {
          type: ["object", "null"],
        },
      },
      required: ["selectedTask"],
    },
  },
  required: ["selection"],
  additionalProperties: false,
};

const qualitySchema = {
  type: "object",
  properties: {
    coding: { type: "object" },
  },
  required: ["coding"],
  additionalProperties: false,
};

const reporterSchema = {
  type: "object",
  properties: {
    projectName: { type: "string" },
    startedAt: { type: "string" },
    completedAt: { type: "string" },
    tasks: { type: "array", items: { type: "object" } },
    qualityChecks: { type: "array", items: { type: "object" } },
    recoveryEvents: { type: "array", items: { type: "object" } },
  },
  required: [
    "projectName",
    "startedAt",
    "completedAt",
    "tasks",
    "qualityChecks",
    "recoveryEvents",
  ],
  additionalProperties: false,
};

const assemblerSchema = {
  type: "object",
  properties: {
    projectName: { type: "string" },
    startedAt: { type: "string" },
    recoveryEvents: {
      type: "array",
      items: { type: "object" },
    },
    selection: { type: "object" },
    coding: { type: "object" },
    quality: { type: "object" },
  },
  required: [
    "projectName",
    "startedAt",
    "recoveryEvents",
    "selection",
    "coding",
    "quality",
  ],
  additionalProperties: false,
};

interface CodingOutput {
  task: PrioritizedTask | null;
  status: "completed" | "failed" | "skipped";
  summary: string;
}

export function createDevNightTools(
  config: DevNightConfig,
  ledger?: TaskLedger,
  codingBudget?: CodingBudget,
) {
  // Step 1: Discover repository tasks once.
  const scoutTool: ToolDefinition<JsonObject, JsonObject> = {
    name: "devnight_repository_scout",
    description:
      "Discover open GitHub issues, failed GitHub Actions workflow runs, and unresolved SonarQube Cloud code findings. Return normalized maintenance tasks with severity and source details.",
    inputSchema: emptySchema,
    annotations: { readOnly: true },

    execute: async () => {
      const tasks = await scanRepository(config);

      if (ledger) {
        for (const task of tasks) {
          await ledger.recordSeen(task.taskId);
        }
      }

      return toJsonObject({ tasks });
    },
  };

  // Step 2: Prioritize the scout's actual output.
  const prioritizerTool: ToolDefinition<JsonObject, JsonObject> = {
    name: "devnight_task_prioritizer",
    description:
      "Prioritize repository tasks and classify them as AUTO_FIX, HUMAN_REVIEW, or REJECT.",
    inputSchema: tasksSchema,
    annotations: { readOnly: true },

    execute: async (input) => {
      const tasks = requireArray<MaintenanceTask>(
        input.tasks,
        "tasks",
      );

      return toJsonObject({
        tasks: prioritizeTasks(tasks),
      });
    },
  };

  // Step 3: Execute only the task supplied by the workflow.
  const codingTool: ToolDefinition<JsonObject, JsonObject> = {
    name: "devnight_coding_agent",
    description:
      "Use Tirion to implement one eligible AUTO_FIX task in the isolated workspace.",
    inputSchema: codingSchema,
    mutating: true,
    annotations: {
      destructive: false,
      risk: "medium",
    },

    execute: async (input) => {
      const selection = requireObject<TaskSelection>(
        input.selection,
        "selection",
      );

      const task = selection.selectedTask;

      if (task === null) {
        const output: CodingOutput = {
          task: null,
          status: "skipped",
          summary: "No eligible AUTO_FIX task was selected.",
        };

        return toJsonObject(output);
      }

      if (task.decision !== "AUTO_FIX") {
        throw new Error("Coding Agent only accepts AUTO_FIX tasks.");
      }

      // Reserve the session-wide coding attempt before invoking Tirion.
      if (codingBudget) {
        await codingBudget.reserveAttempt();
      }

      if (ledger) {
        await ledger.markStarted(task.task.taskId);
      }

      let output: CodingOutput;

      try {
        const result = await executeCodingTask(task, {
          workspacePath: config.workspacePath,
          maxModelRequests: 6,
          timeoutMs: 300_000,
        });

        output = {
          task,
          status: result.ok ? "completed" : "failed",
          summary:
            result.result.text ||
            result.stderr ||
            "Tirion returned no output.",
        };
      } catch (error) {
        const summary =
          error instanceof Error ? error.message : String(error);

        output = {
          task,
          status: "failed",
          summary,
        };
      }

      return toJsonObject(output);
    },
  };

  // Step 4: Verify only successful coding executions.
  const qualityTool: ToolDefinition<JsonObject, JsonObject> = {
    name: "devnight_quality_inspector",
    description:
      "Run repository quality checks after a successful coding task.",
    inputSchema: qualitySchema,
    annotations: { readOnly: true },

    execute: async (input) => {
      const coding = requireObject<CodingOutput>(
        input.coding,
        "coding",
      );

      if (coding.status !== "completed") {
        if (ledger && coding.task) {
          await ledger.markFinished(
            coding.task.task.taskId,
            "failed",
            coding.summary,
          );
        }

        return toJsonObject({
          coding,
          result: null,
          status: "skipped",
        });
      }

      let result: QualityInspectorResult;

      try {
        result = await inspectQuality({
          workspacePath: config.workspacePath,
          sonarProjectKey:
            process.env.DEVNIGHT_SONAR_PROJECT_KEY?.trim() ||
            `${config.githubOwner}_${config.githubRepo}`,
        });
      } catch (error) {
        const summary =
          error instanceof Error ? error.message : String(error);

        if (ledger && coding.task) {
          await ledger.markFinished(
            coding.task.task.taskId,
            "failed",
            `Quality inspection error: ${summary}`,
          );
        }

        return toJsonObject({
          coding,
          result: {
            status: "failed",
            summary: `Quality inspection error: ${summary}`,
          },
          status: "failed",
        });
      }

      if (ledger && coding.task) {
        const localChecksPassed = result.status === "passed";
        const sonarStatus = result.sonarQubeGate.status;

        const sonarRequiresReview =
          !["passed", "not_configured", "not_applicable"].includes(
            sonarStatus,
          );

        const ledgerStatus = !localChecksPassed
          ? "failed"
          : sonarRequiresReview
            ? "awaiting_approval"
            : "completed";

        const ledgerSummary = !localChecksPassed
          ? "Local quality verification failed."
          : sonarRequiresReview
            ? `Local verification passed, but SonarQube requires review: ${sonarStatus}. ${result.sonarQubeGate.message}`
            : `Local verification passed. SonarQube status: ${sonarStatus}.`;

        await ledger.markFinished(
          coding.task.task.taskId,
          ledgerStatus,
          ledgerSummary,
        );
      }

      return toJsonObject({
        coding,
        result,
        status: result.status,
      });
    },
  };


  const selectorTool: ToolDefinition<JsonObject, JsonObject> = {
    name: "devnight_task_selector",
    description:
      "Select eligible AUTO_FIX tasks and classify tasks requiring review or rejection.",
    inputSchema: tasksSchema,
    annotations: { readOnly: true },

    execute: async (input) => {
      const tasks = requireArray<PrioritizedTask>(
        input.tasks,
        "tasks",
      );

      if (ledger) {
        for (const task of tasks) {
          if (!ledger.isEligible(task.task.taskId)) {
            continue;
          }

          if (task.decision === "HUMAN_REVIEW") {
            await ledger.markClassified(
              task.task.taskId,
              "awaiting_approval",
              "Requires human approval.",
            );
          } else if (task.decision === "REJECT") {
            await ledger.markClassified(
              task.task.taskId,
              "rejected",
              "Rejected by task safety policy.",
            );
          }
        }
      }

      const eligibleTasks = ledger
        ? tasks.filter(
            (task) =>
              ledger.isEligible(task.task.taskId) &&
              task.decision === "AUTO_FIX",
          )
        : tasks;

      const selection = selectMaintenanceTask(
        ledger ? eligibleTasks : tasks,
      );

      return toJsonObject({ selection });
    },
  };


  const reportAssemblerTool: ToolDefinition<JsonObject, JsonObject> = {
    name: "devnight_report_assembler",
    description:
      "Assemble accurate task statuses and quality results from workflow execution.",
    inputSchema: assemblerSchema,
    annotations: { readOnly: true },

    execute: (input) => {
      if (
        typeof input.projectName !== "string" ||
        typeof input.startedAt !== "string"
      ) {
        throw new Error("Report metadata is incomplete.");
      }

      const selection = requireObject<TaskSelection>(
        input.selection,
        "selection",
      );

      const coding = requireObject<CodingOutput>(
        input.coding,
        "coding",
      );

      const quality = requireObject<{
        status: string;
        result: QualityInspectorResult | null;
      }>(input.quality, "quality");

      const tasks: TaskReport[] = [];

      if (selection.selectedTask !== null) {
        const qualityPassed =
          quality.result?.status === "passed";

        const completed =
          coding.status === "completed" && qualityPassed;

        tasks.push({
          task: selection.selectedTask,
          status: completed ? "completed" : "failed",
          summary: completed
            ? "Tirion changes passed quality inspection."
            : coding.status !== "completed"
              ? coding.summary
              : "Quality inspection did not pass.",
        });
      }

      tasks.push(
        ...selection.skippedTasks.map((task) => ({
          task,
          status: "skipped" as const,
          summary: "Another higher-priority task was selected.",
        })),
        ...selection.reviewTasks.map((task) => ({
          task,
          status: "awaiting_approval" as const,
          summary: "Requires human approval.",
        })),
        ...selection.rejectedTasks.map((task) => ({
          task,
          status: "rejected" as const,
          summary: "Rejected by task safety policy.",
        })),
      );

      return toJsonObject({
        projectName: input.projectName,
        startedAt: input.startedAt,
        completedAt: new Date().toISOString(),
        tasks,
        qualityChecks: quality.result ? [quality.result] : [],
        recoveryEvents: requireArray<RecoveryEvent>(
          input.recoveryEvents,
          "recoveryEvents",
        ),
      });
    },
  };

  // Step 5: Generate a report from real workflow results.
  const reporterTool: ToolDefinition<JsonObject, JsonObject> = {
    name: "devnight_morning_reporter",
    description:
      "Generate Markdown and JSON morning reports from actual workflow results.",
    inputSchema: reporterSchema,
    annotations: { readOnly: true },

    execute: (input) => {
      if (
        typeof input.projectName !== "string" ||
        typeof input.startedAt !== "string" ||
        typeof input.completedAt !== "string"
      ) {
        throw new Error("Report metadata is incomplete.");
      }

      const reportInput: MorningReportInput = {
        projectName: input.projectName,
        startedAt: input.startedAt,
        completedAt: input.completedAt,
        tasks: requireArray<TaskReport>(input.tasks, "tasks"),
        qualityChecks: requireArray<QualityInspectorResult>(
          input.qualityChecks,
          "qualityChecks",
        ),
        recoveryEvents: requireArray<RecoveryEvent>(
          input.recoveryEvents,
          "recoveryEvents",
        ),
      };

      return toJsonObject(generateMorningReport(reportInput));
    },
  };

  return {
    scoutTool,
    prioritizerTool,
    selectorTool,
    codingTool,
    qualityTool,
    reportAssemblerTool,
    reporterTool,
  };
}
