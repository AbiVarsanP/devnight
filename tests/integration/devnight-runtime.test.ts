import { createDevNightRuntime } from "../../src/storage/omega-storage.js";
import { describe, expect, it } from "vitest";
import {
  createOmega,
  type ToolDefinition,
  type JsonObject,
} from "@future-agi/omega-core";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DevNightConfig } from "../../src/config/env.js";
import { createDevNightWorkflow } from "../../src/workflows/devnight-workflow.js";

function createMockTools() {
  const executionOrder: string[] = [];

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
      description: `Deterministic integration-test tool: ${name}`,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: true,
      },
      execute: (input) => {
        executionOrder.push(name);
        return handler(input);
      },
    };
  }

  const tools = {
    scoutTool: mockTool("devnight_repository_scout", () => ({
      tasks: [task],
    })),

    prioritizerTool: mockTool("devnight_task_prioritizer", (input) => {
      expect(input.tasks).toEqual([task]);
      return { tasks: [task] };
    }),

    selectorTool: mockTool("devnight_task_selector", (input) => {
      expect(input.tasks).toEqual([task]);
      return {
        selection: {
          selectedTask: task,
          reviewTasks: [],
          rejectedTasks: [],
          skippedTasks: [],
        },
      };
    }),

    codingTool: mockTool("devnight_coding_agent", (input) => {
      expect(input.selection).toBeDefined();
      return {
        task,
        status: "completed",
        summary: "Mock coding task completed.",
      };
    }),

    qualityTool: mockTool("devnight_quality_inspector", (input) => {
      expect(input.coding).toBeDefined();
      return {
        coding: input.coding,
        result: { status: "passed" },
        status: "passed",
      };
    }),

    reportAssemblerTool: mockTool(
      "devnight_report_assembler",
      (input) => {
        expect(input.projectName).toBe("DevNight Test");
        expect(input.selection).toBeDefined();
        expect(input.coding).toBeDefined();
        expect(input.quality).toBeDefined();

        return {
          projectName: input.projectName,
          startedAt: input.startedAt,
          completedAt: "2026-12-20T00:00:00.000Z",
          tasks: [
            {
              task,
              status: "completed",
              summary: "Mock coding task passed quality inspection.",
            },
          ],
          qualityChecks: [{ status: "passed" }],
          recoveryEvents: [],
        };
      },
    ),

    reporterTool: mockTool("devnight_morning_reporter", (input) => {
      expect(input.projectName).toBe("DevNight Test");
      expect(input.tasks).toBeDefined();
      expect(input.qualityChecks).toBeDefined();

      return {
        markdown: "# DevNight Test Report",
        status: "completed",
      };
    }),
  };

  return { tools, executionOrder };
}

describe("DevNight Omega runtime integration", () => {
  it("executes all seven workflow stages and passes data between them", async () => {
    const { tools, executionOrder } = createMockTools();

    const config = {} as DevNightConfig;

    const workflow = createDevNightWorkflow(config, tools);

    const storageDirectory = mkdtempSync(
      join(tmpdir(), "devnight-runtime-test-"),
    );

    try {
      const runtime = createDevNightRuntime(
        "devnight-integration-test",
        storageDirectory,
      );

      const { app, checkpointer } = runtime;

      const result = await app.runWorkflow(
        workflow,
        {
          projectName: "DevNight Test",
          startedAt: "2026-12-20T00:00:00.000Z",
          recoveryEvents: [],
        },
        {
          threadId: "devnight-integration-test",
          checkpointer,
        },
      );

      expect(result.status).toBe("succeeded");

      expect(result.steps.map((step) => step.nodeId)).toEqual([
        "input",
        "scout",
        "prioritize",
        "select",
        "code",
        "quality",
        "assemble",
        "report",
        "final",
      ]);

      expect(result.steps.every(
        (step) => step.status === "succeeded",
      )).toBe(true);

      expect(executionOrder).toEqual([
        "devnight_repository_scout",
        "devnight_task_prioritizer",
        "devnight_task_selector",
        "devnight_coding_agent",
        "devnight_quality_inspector",
        "devnight_report_assembler",
        "devnight_morning_reporter",
      ]);

      expect(result.output).toMatchObject({
        markdown: "# DevNight Test Report",
        status: "completed",
      });
    } finally {
      rmSync(storageDirectory, { recursive: true, force: true });
    }
  });
});
