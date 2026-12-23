import { resumeEligibleWorkflows } from "../../src/storage/recovery-executor.js";
import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type {
  JsonObject,
  ToolDefinition,
} from "@future-agi/omega-core";

import type { DevNightConfig } from "../../src/config/env.js";
import { createDevNightTools } from "../../src/workflows/devnight-tools.js";
import { createDevNightWorkflow } from "../../src/workflows/devnight-workflow.js";
import { createDevNightRuntime } from "../../src/storage/omega-storage.js";
import { discoverRecoveries } from "../../src/storage/recovery-discovery.js";

const directories: string[] = [];

async function createStorage() {
  const directory = await mkdtemp(
    join(tmpdir(), "devnight-discovery-"),
  );

  directories.push(directory);
  await mkdir(join(directory, "journals"), { recursive: true });

  return directory;
}

function createMockTools() {
  function mockTool(name: string): ToolDefinition<JsonObject, JsonObject> {
    return {
      name,
      description: `Discovery test tool: ${name}`,
      inputSchema: {
        type: "object",
        properties: {},
        additionalProperties: true,
      },
      annotations: { readOnly: true },
      execute: () => ({}),
    };
  }

  return {
    scoutTool: mockTool("devnight_repository_scout"),
    prioritizerTool: mockTool("devnight_task_prioritizer"),
    selectorTool: mockTool("devnight_task_selector"),
    codingTool: mockTool("devnight_coding_agent"),
    qualityTool: mockTool("devnight_quality_inspector"),
    reportAssemblerTool: mockTool("devnight_report_assembler"),
    reporterTool: mockTool("devnight_morning_reporter"),
  };
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("Recovery discovery integration", () => {
  it("discovers a persisted waiting production-style run without executing Tirion", async () => {
    const storageDirectory = await createStorage();
    const cycleId = "discovery-cycle-123";

    const config: DevNightConfig = {
      githubOwner: "AbiVarsanP",
      githubRepo: "devnight-playground",
      workspacePath: storageDirectory,
      scanIntervalMs: 300000,
    };

    const tools = createMockTools();
    const workflow = createDevNightWorkflow(
      config,
      tools as ReturnType<typeof createDevNightTools>,
    );

    const runtime = createDevNightRuntime(
      cycleId,
      storageDirectory,
      join(storageDirectory, "journals", `${cycleId}.json`),
    );

    const result = await runtime.app.runWorkflow(
      workflow,
      {
        projectName: "AbiVarsanP/devnight-playground",
        startedAt: new Date().toISOString(),
        recoveryEvents: [],
      },
      {
        checkpointer: runtime.checkpointer,
        metadata: {
          devnightCycleId: cycleId,
        },
        breakpoints: {
          after: ["scout"],
        },
      },
    );

    expect(result.status).toBe("waiting");

    const savedRecords = await runtime.runStore.list();

    const assessments = await discoverRecoveries(
      config,
      storageDirectory,
    );

    expect(assessments).toHaveLength(1);
    expect(assessments[0]).toMatchObject({
      runId: result.id,
      cycleId,
      decision: "RESUME_CANDIDATE",
    });

    expect(
      result.steps.some((step) => step.nodeId === "code"),
    ).toBe(false);
  });

  it("resumes a waiting workflow without repeating completed Scout work", async () => {
    const storageDirectory = await createStorage();
    const cycleId = "discovery-resume-cycle-456";
    const scoutExecutions: string[] = [];

    const config: DevNightConfig = {
      githubOwner: "AbiVarsanP",
      githubRepo: "devnight-playground",
      workspacePath: storageDirectory,
      scanIntervalMs: 300000,
    };

    const tools = createMockTools();

    tools.scoutTool.execute = () => {
      scoutExecutions.push("scout");
      return {};
    };

    const workflow = createDevNightWorkflow(
      config,
      tools as ReturnType<typeof createDevNightTools>,
    );

    const runtime = createDevNightRuntime(
      cycleId,
      storageDirectory,
      join(storageDirectory, "journals", `${cycleId}.json`),
    );

    const result = await runtime.app.runWorkflow(
      workflow,
      {
        projectName: "AbiVarsanP/devnight-playground",
        startedAt: new Date().toISOString(),
        recoveryEvents: [],
      },
      {
        checkpointer: runtime.checkpointer,
        metadata: { devnightCycleId: cycleId },
        breakpoints: { after: ["scout"] },
      },
    );

    expect(result.status).toBe("waiting");
    expect(scoutExecutions).toHaveLength(1);

    await resumeEligibleWorkflows(config, storageDirectory, tools);

    const savedRecords = await runtime.runStore.list();
    const recoveredRecord = savedRecords.find(
      (record) => record.id === result.id,
    );

    expect(recoveredRecord?.status).toBe("succeeded");
    expect(scoutExecutions).toHaveLength(1);
  });


  it("drains a resumed workflow and persists its recovery checkpoint", async () => {
    const storageDirectory = await createStorage();
    const cycleId = "recovery-drain-cycle";
    const controller = new AbortController();

    let scoutExecutions = 0;
    let prioritizerExecutions = 0;
    let selectExecutions = 0;
    let codingExecutions = 0;

    const config: DevNightConfig = {
      githubOwner: "AbiVarsanP",
      githubRepo: "devnight-playground",
      workspacePath: storageDirectory,
      scanIntervalMs: 300000,
    };

    const tools = createMockTools();

    tools.scoutTool.execute = () => {
      scoutExecutions++;
      return {};
    };

    tools.prioritizerTool.execute = () => {
      prioritizerExecutions++;
      controller.abort();
      return {};
    };

    tools.selectorTool.execute = () => {
      selectExecutions++;
      return {};
    };

    tools.codingTool.execute = () => {
      codingExecutions++;
      return {};
    };

    const workflow = createDevNightWorkflow(
      config,
      tools as ReturnType<typeof createDevNightTools>,
    );

    const runtime = createDevNightRuntime(
      cycleId,
      storageDirectory,
      join(storageDirectory, "journals", `${cycleId}.json`),
    );

    const initial = await runtime.app.runWorkflow(
      workflow,
      {
        projectName: "AbiVarsanP/devnight-playground",
        startedAt: new Date().toISOString(),
        recoveryEvents: [],
      },
      {
        checkpointer: runtime.checkpointer,
        metadata: { devnightCycleId: cycleId },
        breakpoints: { after: ["scout"] },
      },
    );

    expect(initial.status).toBe("waiting");
    expect(scoutExecutions).toBe(1);

    await resumeEligibleWorkflows(
      config,
      storageDirectory,
      tools,
      controller.signal,
    );

    const records = await runtime.runStore.list();
    const recoveredRecord = records.find(
      (record) => record.id === initial.id,
    );

    expect(recoveredRecord?.status).toBe("waiting");
    expect(scoutExecutions).toBe(1);
    expect(prioritizerExecutions).toBe(1);
    expect(selectExecutions).toBe(0);
    expect(codingExecutions).toBe(0);
  });


  it("drains cleanly at a superstep boundary and persists a resumable run", async () => {
    const storageDirectory = await createStorage();
    const cycleId = "drain-integration-cycle";
    const controller = new AbortController();
    let scoutExecutions = 0;

    const config: DevNightConfig = {
      githubOwner: "AbiVarsanP",
      githubRepo: "devnight-playground",
      workspacePath: storageDirectory,
      scanIntervalMs: 300000,
    };

    const tools = createMockTools();

    tools.scoutTool.execute = () => {
      scoutExecutions++;
      controller.abort();
      return {};
    };

    const workflow = createDevNightWorkflow(
      config,
      tools as ReturnType<typeof createDevNightTools>,
    );

    const runtime = createDevNightRuntime(
      cycleId,
      storageDirectory,
      join(storageDirectory, "journals", `${cycleId}.json`),
    );

    const result = await runtime.app.runWorkflow(
      workflow,
      {
        projectName: "AbiVarsanP/devnight-playground",
        startedAt: new Date().toISOString(),
        recoveryEvents: [],
      },
      {
        checkpointer: runtime.checkpointer,
        metadata: { devnightCycleId: cycleId },
        drain: controller.signal,
      },
    );

    expect(result.status).toBe("waiting");
    expect(scoutExecutions).toBe(1);
    expect(result.steps.some((step) => step.nodeId === "scout")).toBe(true);
    expect(result.steps.some((step) => step.nodeId === "code")).toBe(false);

    const records = await runtime.runStore.list();
    expect(records.some((record) => record.id === result.id)).toBe(true);
  });
});
