import { hostname } from "node:os";
import {
  mkdir,
  open,
  readFile,
  rename,
  unlink,
} from "node:fs/promises";
import { dirname } from "node:path";
import { randomUUID } from "node:crypto";

export interface ProcessLock {
  release(): Promise<void>;
}

interface LockRecord {
  pid: number;
  hostname: string;
  startedAt: string;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;

    if (code === "ESRCH") return false;

    // EPERM means the process exists but cannot be signalled.
    return true;
  }
}

export async function acquireProcessLock(
  lockPath: string,
): Promise<ProcessLock> {
  await mkdir(dirname(lockPath), { recursive: true });

  const currentHost = hostname();

  for (let attempt = 0; attempt < 3; attempt++) {
    let handle;

    try {
      handle = await open(lockPath, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw error;
      }

      let existing: LockRecord;

      try {
        existing = JSON.parse(
          await readFile(lockPath, "utf8"),
        ) as LockRecord;
      } catch {
        throw new Error(
          `Existing lock is unreadable. Inspect it manually: ${lockPath}`,
        );
      }

      if (
        !Number.isSafeInteger(existing.pid) ||
        existing.pid <= 0 ||
        typeof existing.hostname !== "string" ||
        typeof existing.startedAt !== "string"
      ) {
        throw new Error(
          `Existing lock is invalid. Inspect it manually: ${lockPath}`,
        );
      }

      if (existing.hostname !== currentHost) {
        throw new Error(
          `Lock belongs to another host (${existing.hostname}). Manual inspection required.`,
        );
      }

      if (isProcessAlive(existing.pid)) {
        throw new Error(
          `Another DevNight controller is running (PID ${existing.pid}).`,
        );
      }

      // Atomically move the stale lock out of the active lock path.
      const stalePath = `${lockPath}.stale-${randomUUID()}`;

      try {
        await rename(lockPath, stalePath);
      } catch (renameError) {
        if (
          (renameError as NodeJS.ErrnoException).code === "ENOENT"
        ) {
          continue;
        }

        throw renameError;
      }

      // Remove only the lock file moved by this takeover attempt.
      await unlink(stalePath);
      continue;
    }

    try {
      await handle.writeFile(
        JSON.stringify({
          pid: process.pid,
          hostname: currentHost,
          startedAt: new Date().toISOString(),
        } satisfies LockRecord),
        "utf8",
      );
    } finally {
      await handle.close();
    }

    let released = false;

    return {
      async release() {
        if (released) return;
        released = true;

        try {
          const content = await readFile(lockPath, "utf8");
          const lock = JSON.parse(content) as LockRecord;

          if (
            lock.pid === process.pid &&
            lock.hostname === currentHost
          ) {
            await unlink(lockPath);
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
            throw error;
          }
        }
      },
    };
  }

  throw new Error(
    `Could not safely acquire process lock after retries: ${lockPath}`,
  );
}
