import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { TaskLedger } from "../../src/storage/task-ledger.js";

const directories: string[] = [];

async function createLedger() {
  const directory = await mkdtemp(join(tmpdir(), "devnight-ledger-"));
  directories.push(directory);

  const ledger = new TaskLedger(join(directory, "ledger.json"));
  await ledger.initialize();

  return ledger;
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("TaskLedger", () => {
  it("starts with an empty ledger", async () => {
    const ledger = await createLedger();

    expect(ledger.getEntries()).toHaveLength(0);
    expect(ledger.isEligible("github:1")).toBe(true);
  });

  it("allows pending tasks but blocks tasks after processing starts", async () => {
    const ledger = await createLedger();

    await ledger.recordSeen("github:1");

    expect(ledger.isEligible("github:1")).toBe(true);

    await ledger.markStarted("github:1");

    expect(ledger.isEligible("github:1")).toBe(false);
  });

  it("persists completed tasks across ledger instances", async () => {
    const directory = await mkdtemp(join(tmpdir(), "devnight-ledger-"));
    directories.push(directory);

    const filePath = join(directory, "ledger.json");
    const first = new TaskLedger(filePath);

    await first.initialize();
    await first.markStarted("github:1");
    await first.markFinished("github:1", "completed", "README improved.");

    const second = new TaskLedger(filePath);
    await second.initialize();

    expect(second.getEntry("github:1")?.status).toBe("completed");
    expect(second.isEligible("github:1")).toBe(false);
  });

  it("marks in-progress tasks interrupted after a restart", async () => {
    const ledger = await createLedger();

    await ledger.markStarted("github:2");

    const interrupted = await ledger.markInterruptedTasks();

    expect(interrupted).toEqual(["github:2"]);
    expect(ledger.getEntry("github:2")?.status).toBe("interrupted");
  });

  it("rejects completion of tasks that are not in progress", async () => {
    const ledger = await createLedger();

    await expect(
      ledger.markFinished("github:3", "completed"),
    ).rejects.toThrow("not currently in progress");
  });

  it("does not automatically retry failed tasks", async () => {
    const ledger = await createLedger();

    await ledger.markStarted("github:4");
    await ledger.markFinished("github:4", "failed", "Test failure.");

    expect(ledger.isEligible("github:4")).toBe(false);
    expect(ledger.getEntry("github:4")?.attempts).toBe(1);
  });


  it("classifies pending tasks as awaiting approval", async () => {
    const ledger = await createLedger();

    await ledger.recordSeen("github:5");
    await ledger.markClassified(
      "github:5",
      "awaiting_approval",
      "Requires human approval.",
    );

    expect(ledger.getEntry("github:5")?.status).toBe("awaiting_approval");
    expect(ledger.isEligible("github:5")).toBe(false);
  });

  it("classifies pending tasks as rejected", async () => {
    const ledger = await createLedger();

    await ledger.recordSeen("github:6");
    await ledger.markClassified(
      "github:6",
      "rejected",
      "Unsafe maintenance operation.",
    );

    expect(ledger.getEntry("github:6")?.status).toBe("rejected");
    expect(ledger.isEligible("github:6")).toBe(false);
  });

  it("does not allow classification of an in-progress task", async () => {
    const ledger = await createLedger();

    await ledger.markStarted("github:7");

    await expect(
      ledger.markClassified("github:7", "rejected"),
    ).rejects.toThrow("cannot be classified");
  });

  it("does not allow classification of an already completed task", async () => {
    const ledger = await createLedger();

    await ledger.markStarted("github:8");
    await ledger.markFinished("github:8", "completed");

    await expect(
      ledger.markClassified("github:8", "rejected"),
    ).rejects.toThrow("cannot be classified");

    expect(ledger.getEntry("github:8")?.status).toBe("completed");
  });

    it("resolves an interrupted task after verification", async () => {
      const ledger = await createLedger();

      await ledger.recordSeen("github:recovery");
      await ledger.markStarted("github:recovery");
      await ledger.markInterruptedTasks();

      await ledger.resolveInterrupted(
        "github:recovery",
        "completed",
        "Changes independently verified.",
      );

      expect(ledger.getEntry("github:recovery")?.status)
        .toBe("completed");

      expect(ledger.isEligible("github:recovery")).toBe(false);
    });

    it("does not resolve a task that was not interrupted", async () => {
      const ledger = await createLedger();

      await ledger.recordSeen("github:pending");

      await expect(
        ledger.resolveInterrupted(
          "github:pending",
          "completed",
          "Verified.",
        ),
      ).rejects.toThrow("not currently interrupted");
    });
});
