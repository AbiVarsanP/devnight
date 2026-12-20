import type { DevNightConfig } from "../config/env.js";
import { scanRepository } from "./repository-scout-agent.js";
import {
  prioritizeTasks,
  type PrioritizedTask,
} from "./task-prioritizer.js";

export async function discoverAndPrioritize(
  config: DevNightConfig,
): Promise<PrioritizedTask[]> {
  const tasks = await scanRepository(config);

  return prioritizeTasks(tasks);
}