import { describe, expect, it, vi } from "vitest";
import {
  collectSonarQubeFindings,
  mapSonarQubeIssues,
} from "../../src/services/sonarqube-client.js";

describe("SonarQube client", () => {
  const issue = {
    key: "issue-123",
    message: "Remove this security hotspot",
    severity: "BLOCKER",
    component: "AbiVarsanP_devnight:src/index.ts",
    line: 42,
    rule: "typescript:S1234",
  };

  it("maps SonarQube issues into DevNight findings", () => {
    const findings = mapSonarQubeIssues(
      [issue],
      "AbiVarsanP_devnight",
    );

    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({
      id: "issue-123",
      source: "sonarqube",
      title: "Remove this security hotspot",
      severity: "critical",
      state: "open",
    });
    expect(findings[0].url).toContain("sonarcloud.io");
  });

  it("maps SonarQube severity levels correctly", () => {
    const findings = mapSonarQubeIssues(
      ["BLOCKER", "CRITICAL", "MAJOR", "MINOR", "INFO"].map(
        (severity, index) => ({
          ...issue,
          key: `issue-${index}`,
          severity,
        }),
      ),
      "AbiVarsanP_devnight",
    );

    expect(findings.map((finding) => finding.severity)).toEqual([
      "critical",
      "critical",
      "high",
      "medium",
      "low",
    ]);
  });

  it("rejects a missing token", async () => {
    await expect(
      collectSonarQubeFindings({
        projectKey: "AbiVarsanP_devnight",
        token: "",
      }),
    ).rejects.toThrow("SONAR_TOKEN is required");
  });

  it("sends an authenticated request and returns findings", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          total: 1,
          paging: { total: 1 },
          issues: [issue],
        }),
        { status: 200 },
      ),
    );

    const findings = await collectSonarQubeFindings({
      projectKey: "AbiVarsanP_devnight",
      token: "test-token",
      fetchImpl: fetchMock,
    });

    expect(findings).toHaveLength(1);

    const [request, init] = fetchMock.mock.calls[0];

    expect(String(request)).toContain("/api/issues/search");
    expect(String(request)).toContain("componentKeys=AbiVarsanP_devnight");
    expect(init?.headers).toMatchObject({
      Authorization: "Bearer test-token",
      Accept: "application/json",
    });
  });

  it("fetches multiple pages", async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total: 2,
            paging: { total: 2 },
            issues: [{ ...issue, key: "issue-1" }],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            total: 2,
            paging: { total: 2 },
            issues: [{ ...issue, key: "issue-2" }],
          }),
          { status: 200 },
        ),
      );

    const findings = await collectSonarQubeFindings({
      projectKey: "AbiVarsanP_devnight",
      token: "test-token",
      fetchImpl: fetchMock,
    });

    expect(findings).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain("p=2");
  });

  it("reports API errors instead of returning empty findings", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("Unauthorized", { status: 401 }),
    );

    await expect(
      collectSonarQubeFindings({
        projectKey: "AbiVarsanP_devnight",
        token: "invalid-token",
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow("HTTP 401");
  });

    it("rejects an invalid pagination total", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          total: "invalid",
          issues: [],
        }),
        { status: 200 },
      ),
    );

    await expect(
      collectSonarQubeFindings({
        projectKey: "AbiVarsanP_devnight",
        token: "test-token",
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow("invalid issues response");
  });

  it("rejects malformed issue records", async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          total: 1,
          issues: [{ key: "issue-123" }],
        }),
        { status: 200 },
      ),
    );

    await expect(
      collectSonarQubeFindings({
        projectKey: "AbiVarsanP_devnight",
        token: "test-token",
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow("malformed issue records");
  });

    it("rejects an untrusted API host before sending the token", async () => {
    const fetchMock = vi.fn<typeof fetch>();

    await expect(
      collectSonarQubeFindings({
        projectKey: "AbiVarsanP_devnight",
        token: "test-token",
        baseUrl: "https://attacker.example",
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow("Untrusted SonarQube base URL");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects insecure remote HTTP URLs", async () => {
    const fetchMock = vi.fn<typeof fetch>();

    await expect(
      collectSonarQubeFindings({
        projectKey: "AbiVarsanP_devnight",
        token: "test-token",
        baseUrl: "http://sonarcloud.io",
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow("Untrusted SonarQube base URL");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])(
    "rejects an invalid issue line number: %s",
    async (line) => {
      const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          JSON.stringify({
            total: 1,
            paging: { total: 1 },
            issues: [{ ...issue, line }],
          }),
          { status: 200 },
        ),
      );

      await expect(
        collectSonarQubeFindings({
          projectKey: "AbiVarsanP_devnight",
          token: "test-token",
          fetchImpl: fetchMock,
        }),
      ).rejects.toThrow("malformed issue records");
    },
  );
});