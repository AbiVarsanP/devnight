import { describe, expect, it } from "vitest";
import { parseTirionJsonl } from "../../src/services/tirion-parser.js";

describe("parseTirionJsonl", () => {
  it("extracts successful completion and session ID", () => {
    const output = [
      JSON.stringify({
        type: "stream_header",
        data: { session_id: "session-123" },
      }),
      JSON.stringify({
        type: "completed",
        data: { text: "DEVNIGHT_OK" },
      }),
      JSON.stringify({
        type: "run_outcome",
        data: { outcome: { status: "completed" } },
      }),
    ].join("\n");

    const result = parseTirionJsonl(output);

    expect(result.status).toBe("completed");
    expect(result.sessionId).toBe("session-123");
    expect(result.text).toBe("DEVNIGHT_OK");
  });

  it("captures warning messages", () => {
    const output = JSON.stringify({
      type: "warning",
      data: { message: "Provider adjustment" },
    });

    expect(parseTirionJsonl(output).warnings).toEqual([
      "Provider adjustment",
    ]);
  });

  it("marks failed execution as failed", () => {
    const output = JSON.stringify({
      type: "run_outcome",
      data: { outcome: { status: "failed" } },
    });

    expect(parseTirionJsonl(output).status).toBe("failed");
  });

  it("marks missing completion as incomplete", () => {
    const output = JSON.stringify({
      type: "started",
    });

    expect(parseTirionJsonl(output).status).toBe("incomplete");
  });

  it("extracts token usage and estimated cost", () => {
    const output = [
      JSON.stringify({
        type: "completed",
        data: {
          text: "Done",
          cost: {
            input_tokens: 1000,
            output_tokens: 200,
            estimated_usd_micros: 1500,
          },
        },
      }),
      JSON.stringify({
        type: "run_outcome",
        data: { outcome: { status: "completed" } },
      }),
    ].join("\n");

    const result = parseTirionJsonl(output);

    expect(result.usage).toEqual({
      inputTokens: 1000,
      outputTokens: 200,
      estimatedCostUsd: 0.0015,
    });
  });
});