import {
  defineWorkflow,
  toolStep,
} from "@future-agi/omega-core";

import type { DevNightConfig } from "../config/env.js";
import { createDevNightTools } from "./devnight-tools.js";

type DevNightTools = ReturnType<typeof createDevNightTools>;

export function createDevNightWorkflow(
  config: DevNightConfig,
  toolsOverride?: DevNightTools,
) {
  const tools = toolsOverride ?? createDevNightTools(config);

  return defineWorkflow({
    id: "devnight-maintenance",
    name: "DevNight Autonomous Maintenance",
    description:
      "Discover, prioritize, safely fix, verify, and report repository maintenance tasks.",

    steps: [
      toolStep("scout", tools.scoutTool, {
        input: {},
      }),

      toolStep("prioritize", tools.prioritizerTool, {
        inputFrom: "nodes.scout.content",
      }),

      toolStep("select", tools.selectorTool, {
        inputFrom: "nodes.prioritize.content",
      }),

      toolStep("code", tools.codingTool, {
        inputFrom: "nodes.select.content",
      }),

      toolStep("quality", tools.qualityTool, {
        input: {
          coding: "{{nodes.code.content}}",
        },
      }),

      toolStep("assemble", tools.reportAssemblerTool, {
        input: {
          projectName: "{{input.projectName}}",
          startedAt: "{{input.startedAt}}",
          recoveryEvents: "{{input.recoveryEvents}}",
          selection: "{{nodes.select.content.selection}}",
          coding: "{{nodes.code.content}}",
          quality: "{{nodes.quality.content}}",
        },
      }),

      toolStep("report", tools.reporterTool, {
        inputFrom: "nodes.assemble.content",
      }),
    ],
  });
}
