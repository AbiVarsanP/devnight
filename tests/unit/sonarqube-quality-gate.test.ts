
import { describe, expect, it, vi } from "vitest";
import { checkSonarQubeQualityGate } from "../../src/services/sonarqube-quality-gate.js";

function createFetchMock(
  gateStatus: string,
  gateHttpStatus = 200,
  analysisRevision = "abc123",
  analysisHttpStatus = 200,
) {
  return vi.fn()
    .mockResolvedValueOnce({
      ok: analysisHttpStatus >= 200 && analysisHttpStatus < 300,
      status: analysisHttpStatus,
      json: async () => ({
        analyses: [
          {
            key: "analysis-123",
            revision: analysisRevision,
          },
        ],
      }),
    })
    .mockResolvedValueOnce({
      ok: gateHttpStatus >= 200 && gateHttpStatus < 300,
      status: gateHttpStatus,
      json: async () => ({
        projectStatus: {
          status: gateStatus,
          conditions: [
            {
              metricKey: "new_coverage",
              status: "OK",
              actualValue: "85.0",
              errorThreshold: "80",
            },
          ],
        },
      }),
    });
}

const validOptions = {
  projectKey: "test-project",
  branch: "feature/test",
  revision: "abc123",
  workingTreeClean: true,
  token: "test-token",
};

describe("SonarQube Quality Gate", () => {
  it("returns passed for a matching analysis with an OK gate", async () => {
    const fetchMock = createFetchMock("OK");

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("passed");
    expect(result.analysisId).toBe("analysis-123");
    expect(result.conditions).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const analysisRequest = fetchMock.mock.calls[0];
    expect(String(analysisRequest[0])).toContain("branch=feature%2Ftest");
    expect(analysisRequest[1].headers).toMatchObject({
      Authorization: "Bearer test-token",
    });

    const gateRequest = fetchMock.mock.calls[1];
    expect(String(gateRequest[0])).toContain(
      "analysisId=analysis-123",
    );
  });

  it.each(["ERROR", "WARN"])(
    "returns failed when the Quality Gate is %s",
    async (status) => {
      const fetchMock = createFetchMock(status);

      const result = await checkSonarQubeQualityGate({
        ...validOptions,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(result.status).toBe("failed");
    },
  );

  it("returns not_computed when the Quality Gate is NONE", async () => {
    const fetchMock = createFetchMock("NONE");

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("not_computed");
  });

  it("returns not_configured when the token is missing", async () => {
    const fetchMock = createFetchMock("OK");

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      token: "",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("not_configured");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("keeps local verification separate from SonarQube on a dirty working tree", async () => {
    const fetchMock = createFetchMock("OK");

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      workingTreeClean: false,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("not_computed");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects an analysis with a different Git revision", async () => {
    const fetchMock = createFetchMock(
      "OK",
      200,
      "different-revision",
    );

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("not_computed");
    expect(result.message).toContain("No SonarQube analysis matches");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("returns not_computed when the branch has no analysis", async () => {
    const fetchMock = createFetchMock("OK", 200, "abc123", 404);

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("not_computed");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([401, 500])(
    "returns error when the Quality Gate API responds with HTTP %i",
    async (httpStatus) => {
      const fetchMock = createFetchMock("OK", httpStatus);

      const result = await checkSonarQubeQualityGate({
        ...validOptions,
        fetchImpl: fetchMock as unknown as typeof fetch,
      });

      expect(result.status).toBe("error");
      expect(result.message).toContain(`HTTP ${httpStatus}`);
    },
  );

  it("returns error for an unexpected Quality Gate status", async () => {
    const fetchMock = createFetchMock("UNKNOWN");

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("error");
    expect(result.message).toContain("unexpected Quality Gate status");
  });

    it("rejects an untrusted API host without sending the token", async () => {
    const fetchMock = createFetchMock("OK");

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      baseUrl: "https://attacker.example",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("error");
    expect(result.message).toContain("Untrusted SonarQube base URL");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects insecure remote HTTP URLs", async () => {
    const fetchMock = createFetchMock("OK");

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      baseUrl: "http://sonarcloud.io",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("error");
    expect(result.message).toContain("Untrusted SonarQube base URL");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("allows an explicit localhost HTTP test server", async () => {
    const fetchMock = createFetchMock("OK");

    const result = await checkSonarQubeQualityGate({
      ...validOptions,
      baseUrl: "http://localhost:9000",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    expect(result.status).toBe("passed");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
