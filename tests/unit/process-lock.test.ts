import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acquireProcessLock } from "../../src/storage/process-lock.js";

describe("process lock", () => {
  let directory: string;

  afterEach(async () => {
    if (directory) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it("acquires a lock when none exists", async () => {
    directory = await mkdtemp(join(tmpdir(), "devnight-lock-"));
    const lock = await acquireProcessLock(join(directory, "controller.lock"));

    await expect(
      acquireProcessLock(join(directory, "controller.lock")),
    ).rejects.toThrow("Another DevNight controller");

    await lock.release();
  });

  it("allows acquisition after release", async () => {
    directory = await mkdtemp(join(tmpdir(), "devnight-lock-"));
    const path = join(directory, "controller.lock");

    const first = await acquireProcessLock(path);
    await first.release();

    const second = await acquireProcessLock(path);
    await second.release();
  });

  it("makes release safe to call twice", async () => {
    directory = await mkdtemp(join(tmpdir(), "devnight-lock-"));
    const lock = await acquireProcessLock(join(directory, "controller.lock"));

    await lock.release();
    await expect(lock.release()).resolves.toBeUndefined();
  });
});
