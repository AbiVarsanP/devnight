import { discoverAndPrioritize } from "../src/agents/task-prioritizer-agent.js";
import { executeCodingTask } from "../src/agents/coding-agent.js";
import type { DevNightConfig } from "../src/config/env.js";

const config: DevNightConfig = {
  githubOwner: "AbiVarsanP",
  githubRepo: "devnight-playground",
  workspacePath:
    "C:\\Users\\ABIVARSAN\\Hash\\Projects\\devnight-playground",
  scanIntervalMs: 300_000,
};

const tasks = await discoverAndPrioritize(config);
const task = tasks.find((item) => item.task.id === "1");

if (!task) {
  throw new Error("GitHub issue #1 was not found.");
}

if (task.decision !== "AUTO_FIX") {
  throw new Error(`Issue #1 is not eligible for automatic fixing: ${task.decision}`);
}

console.log("Selected task:", task.task.title);
console.log("Decision:", task.decision);

const result = await executeCodingTask(task, {
  workspacePath: config.workspacePath,
  maxModelRequests: 1,
  timeoutMs: 120_000,
});

console.log("Tirion status:", result.result.status);
console.log("Exit code:", result.exitCode);
console.log("Successful:", result.ok);
console.log("Output:", result.result.text);
console.log("Warnings:", result.result.warnings);
console.log("Stderr:", result.stderr);

if (!result.ok) {
  process.exitCode = 1;
}
