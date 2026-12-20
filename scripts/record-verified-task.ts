import { TaskLedger } from "../src/storage/task-ledger.js";

const ledger = new TaskLedger("./runs/task-ledger.json");
await ledger.initialize();

const taskId = "github:1";
const existing = ledger.getEntry(taskId);

if (existing) {
  console.log("Existing ledger entry:", existing);
  if (existing.status !== "completed") {
    throw new Error("Existing task is not completed. No changes made.");
  }
  console.log("Task is already recorded as completed.");
} else {
  await ledger.recordSeen(taskId);
  await ledger.markStarted(taskId);
  await ledger.markFinished(
    taskId,
    "completed",
    "README overview, installation instructions, usage examples, clone command, and Git examples verified. git diff --check passed. Existing changes reused; Tirion was not invoked."
  );
  console.log("Issue #1 recorded as completed.");
}

console.log("Ledger entries:", ledger.getEntries());
