import { resolve } from "node:path";
import { vi } from "vitest";
const { runTirionMock } = vi.hoisted(() => ({
  runTirionMock: vi.fn(),
}));

vi.mock("../../src/services/tirion-client.js", () => ({
  runTirion: runTirionMock,
}));
import { executeCodingTask } from "../../src/agents/coding-agent.js";
import { describe, expect, it } from "vitest";
import {
  buildCodingPrompt,
} from "../../src/agents/coding-agent.js";
import type { PrioritizedTask } from "../../src/agents/task-prioritizer.js";

const safeTask: PrioritizedTask = {
  task: {
    taskId: "github:42",
    id: "42",
    source: "github",
    title: "Fix missing input validation",
    description: "Validate empty user input.",
    severity: "medium",
    state: "open",
  },
  score: 50,
  decision: "AUTO_FIX",
  reason: "Task passed the initial safety filters.",
};

describe("Coding Agent", () => {
  it("builds a prompt for an approved maintenance task", () => {
    const prompt = buildCodingPrompt(safeTask);

    expect(prompt).toContain("Fix missing input validation");
    expect(prompt).toContain("github:42");
    expect(prompt).toContain("Do not commit, push, merge, or publish");
  });

  it("rejects tasks requiring human review", () => {
    const task = {
      ...safeTask,
      decision: "HUMAN_REVIEW",
    } as PrioritizedTask;

    expect(() => buildCodingPrompt(task)).toThrow(
      "Coding Agent only accepts AUTO_FIX tasks.",
    );
  });

  it("rejects prohibited tasks", () => {
    const task = {
      ...safeTask,
      decision: "REJECT",
    } as PrioritizedTask;

    expect(() => buildCodingPrompt(task)).toThrow(
      "Coding Agent only accepts AUTO_FIX tasks.",
    );
  });

  it("rejects closed tasks", () => {
    const task: PrioritizedTask = {
      ...safeTask,
      task: {
        ...safeTask.task,
        state: "closed",
      },
    };

    expect(() => buildCodingPrompt(task)).toThrow(
      "Coding Agent only accepts open tasks.",
    );
  });

  it("rejects a relative workspace path", async () => {
    await expect(
      executeCodingTask(safeTask, {
        workspacePath: ".",
      }),
    ).rejects.toThrow(
      "Coding Agent requires an absolute workspace path.",
    );
  });

  it("rejects unsafe tasks even when marked AUTO_FIX", () => {
    const unsafeTask: PrioritizedTask = {
      ...safeTask,
      task: {
        ...safeTask.task,
        title: "Delete production database",
      },
    };
  
    expect(() => buildCodingPrompt(unsafeTask)).toThrow(
      "Coding Agent rejected an unsafe maintenance task.",
    );
  });

  it("passes the approved task and workspace to Tirion", async () => {
    runTirionMock.mockResolvedValue({
      result: {
        status: "completed",
        text: "Fix implemented",
        warnings: [],
      },
      exitCode: 0,
      stderr: "",
      timedOut: false,
      ok: true,
    });
  
    const { executeCodingTask } = await import(
      "../../src/agents/coding-agent.js"
    );
  
    const result = await executeCodingTask(safeTask, {
      workspacePath: resolve("sandbox"),
      executablePath: "tirion.exe",
    });
  
    expect(result.ok).toBe(true);
  
    expect(runTirionMock).toHaveBeenCalledWith(
      expect.stringContaining("Fix missing input validation"),
      expect.objectContaining({
        cwd: resolve("sandbox"),
        executablePath: "tirion.exe",
      }),
    );
  });
});
