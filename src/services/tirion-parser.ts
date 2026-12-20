export interface TirionResult {
  sessionId?: string;
  status: "completed" | "failed" | "incomplete";
  text: string;
  warnings: string[];
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    estimatedCostUsd?: number;
  };
}

export function parseTirionJsonl(output: string): TirionResult {
  const result: TirionResult = {
    status: "incomplete",
    text: "",
    warnings: [],
  };

  let completed = false;
  let runOutcome: string | undefined;

  for (const line of output.split(/\r?\n/)) {
    if (!line.trim()) continue;

    let event: {
      type?: string;
      data?: any;
    };

    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }

    switch (event.type) {
      case "stream_header":
        result.sessionId = event.data?.session_id;
        break;

      case "warning":
        if (event.data?.message) {
          result.warnings.push(event.data.message);
        }
        break;

      case "completed": {
        completed = true;
        result.text = event.data?.text ?? "";

        const cost = event.data?.cost;

        if (cost) {
          result.usage = {
            inputTokens: cost.input_tokens,
            outputTokens: cost.output_tokens,
            estimatedCostUsd:
              typeof cost.estimated_usd_micros === "number"
                ? cost.estimated_usd_micros / 1_000_000
                : undefined,
          };
        }

        break;
      }

      case "run_outcome":
        runOutcome = event.data?.outcome?.status;
        break;
    }
  }

  if (completed && runOutcome === "completed") {
    result.status = "completed";
  } else if (
    runOutcome === "failed" ||
    runOutcome === "cancelled" ||
    runOutcome === "interrupted"
  ) {
    result.status = "failed";
  }

  return result;
}
