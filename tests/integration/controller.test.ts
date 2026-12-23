import { beforeEach, describe, expect, it, vi } from "vitest";
import { CodingBudget } from "../../src/storage/coding-budget.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const mocks = vi.hoisted(() => ({
  resume: vi.fn(),
  runWorkflow: vi.fn(),
  createTools: vi.fn(),
  createWorkflow: vi.fn(),
  createRuntime: vi.fn(),
}));

vi.mock("../../src/storage/recovery-executor.js", () => ({
  resumeEligibleWorkflows: mocks.resume,
}));

vi.mock("../../src/workflows/devnight-tools.js", () => ({
  createDevNightTools: mocks.createTools,
}));

vi.mock("../../src/workflows/devnight-workflow.js", () => ({
  createDevNightWorkflow: mocks.createWorkflow,
}));

vi.mock("../../src/storage/omega-storage.js", () => ({
  createDevNightRuntime: mocks.createRuntime,
}));


import { runMaintenanceCycleLocked } from "../../src/controller.js";
import { TaskLedger } from "../../src/storage/task-ledger.js";
import type { DevNightConfig } from "../../src/config/env.js";

describe("Maintenance controller", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.resume.mockResolvedValue(undefined);
    mocks.runWorkflow.mockResolvedValue({
      id: "controller-test-run",
      status: "succeeded",
      steps: [],
    });
    mocks.createRuntime.mockReturnValue({
      app: { runWorkflow: mocks.runWorkflow },
      checkpointer: {},
    });
    mocks.createTools.mockReturnValue({});
    mocks.createWorkflow.mockReturnValue({});
  });

  it("checks recovery before starting a new maintenance cycle", async () => {
    const config: DevNightConfig = {
      githubOwner: "AbiVarsanP",
      githubRepo: "devnight-playground",
      workspacePath: process.cwd(),
      scanIntervalMs: 300000,
    };

    const ledger = {
      getEntries: () => [],
    } as unknown as TaskLedger;

    const order: string[] = [];

    mocks.resume.mockImplementation(async () => {
      order.push("recovery");
    });

    mocks.runWorkflow.mockImplementation(async () => {
      order.push("new-cycle");
      return {
        id: "controller-test-run",
        status: "succeeded",
        steps: [],
      };
    });

    const controller = new AbortController();

    const budgetDirectory = await mkdtemp(
      join(tmpdir(), "devnight-controller-"),
    );
    const codingBudget = new CodingBudget(
      join(budgetDirectory, "coding-budget.json"),
    );
    await codingBudget.initialize();

    await runMaintenanceCycleLocked(
      config,
      ledger,
      "./runs/controller-test",
      controller.signal,
      codingBudget,
    );

    const runOptions = mocks.runWorkflow.mock.calls[0]?.[2];

    expect(runOptions).toBeDefined();
    expect(runOptions.drain).toBe(controller.signal);

    expect(order).toEqual(["recovery", "new-cycle"]);
    expect(mocks.resume).toHaveBeenCalledTimes(1);
    expect(mocks.runWorkflow).toHaveBeenCalledTimes(1);
  });


});