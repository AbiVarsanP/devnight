import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { CodingBudget } from "../../src/storage/coding-budget.js";

const directories: string[] = [];

async function createBudget(maxAttempts = 3) {
  const directory = await mkdtemp(join(tmpdir(), "devnight-budget-"));
  directories.push(directory);

  const budget = new CodingBudget(
    join(directory, "coding-budget.json"),
    maxAttempts,
  );

  await budget.initialize();

  return { budget, directory };
}

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, { recursive: true, force: true }),
    ),
  );
});

describe("CodingBudget", () => {
  it("starts with the configured number of attempts", async () => {
    const { budget } = await createBudget();

    expect(budget.reservedAttempts).toBe(0);
    expect(budget.remainingAttempts).toBe(3);
  });

  it("reserves attempts and enforces the limit", async () => {
    const { budget } = await createBudget();

    expect(await budget.reserveAttempt()).toBe(1);
    expect(await budget.reserveAttempt()).toBe(2);
    expect(await budget.reserveAttempt()).toBe(3);

    expect(budget.remainingAttempts).toBe(0);

    await expect(budget.reserveAttempt())
      .rejects.toThrow("Session coding-attempt budget exhausted.");
  });

  it("persists reservations across instances", async () => {
    const { budget, directory } = await createBudget();

    await budget.reserveAttempt();

    const restored = new CodingBudget(
      join(directory, "coding-budget.json"),
      3,
    );

    await restored.initialize();

    expect(restored.reservedAttempts).toBe(1);
    expect(restored.remainingAttempts).toBe(2);
  });

  it("rejects a changed budget limit", async () => {
    const { directory } = await createBudget(3);

    const restored = new CodingBudget(
      join(directory, "coding-budget.json"),
      5,
    );

    await expect(restored.initialize())
      .rejects.toThrow("Stored coding budget limit does not match configuration.");
  });

  it("rejects invalid limits", async () => {
    expect(
      () => new CodingBudget("./coding-budget.json", 0),
    ).toThrow("Maximum coding attempts must be a positive integer.");
  });

  it("requires initialization before reading or reserving", async () => {
    const budget = new CodingBudget("./coding-budget.json", 3);

    expect(() => budget.remainingAttempts)
      .toThrow("Call initialize() before using the coding budget.");

    await expect(budget.reserveAttempt())
      .rejects.toThrow("Call initialize() before using the coding budget.");
  });
});
