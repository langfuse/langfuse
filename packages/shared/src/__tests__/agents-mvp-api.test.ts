import { afterEach, describe, expect, it, vi } from "vitest";
import { agentsMvpApiScenario } from "../../scripts/seeder/scenarios/agents-mvp-api";
import { buildAgentsMvpFixture } from "../../scripts/seeder/scenarios/agents-mvp";
import { parseClickhouseUTCDateTimeFormat } from "../server";
import { type ScenarioContext } from "../../scripts/seeder/scenarios/types";

const context: ScenarioContext = {
  projectId: "7a88fb47-b4e2-43b8-a06c-a5ce950dc53a",
  environment: "default",
  seed: 42,
  idPrefix: "agents-api-check",
  dryRun: true,
  baseUrl: "http://localhost:3000",
  log: () => {},
};
const params = { days: 1, "extra-agents": 0, v4: true };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("public Agents preview seed", () => {
  it("adds stable, varied activity within completed UTC days without changing baseline controls", () => {
    const anchor = Date.parse("2026-12-09T00:00:00Z");
    const baseParams = { ...params, days: 28 };
    const baseline = buildAgentsMvpFixture(context, baseParams, anchor);
    const fixture = buildAgentsMvpFixture(
      context,
      { ...baseParams, "activity-per-day": 24 },
      anchor,
    );
    const larger = buildAgentsMvpFixture(
      context,
      { ...baseParams, "activity-per-day": 48 },
      anchor,
    );
    const activity = fixture.observations.filter(
      (row) => row.metadata?.fixture === "activity",
    );
    expect(activity.length).toBeGreaterThan(1000);
    const signature = (row: (typeof activity)[number]) => [
      row.id,
      row.start_time,
      row.end_time,
      row.metadata,
      row.usage_details,
      row.cost_details,
    ];
    const largerById = new Map(larger.observations.map((row) => [row.id, row]));
    expect(activity.map(signature)).toEqual(
      activity.map((row) => signature(largerById.get(row.id)!)),
    );
    expect(
      fixture.observations
        .filter((row) => row.metadata?.fixture !== "activity")
        .map(signature),
    ).toEqual(baseline.observations.map(signature));
    const names = new Set<string>();
    for (const row of activity) {
      const day = Number(row.trace_id!.match(/-d(\d+)-activity-/)![1]);
      const from = anchor - (day + 1) * 86_400_000;
      expect(
        parseClickhouseUTCDateTimeFormat(row.start_time).getTime(),
      ).toBeGreaterThanOrEqual(from);
      expect(
        parseClickhouseUTCDateTimeFormat(row.end_time!).getTime(),
      ).toBeLessThan(from + 86_400_000);
      for (const key of [
        "attributes.agent.name",
        "lc_agent_name",
        "attributes.gen_ai.agent.name",
      ])
        if (row.metadata?.[key]) names.add(String(row.metadata[key]));
    }
    expect(names.size).toBeGreaterThanOrEqual(8);
    expect(
      new Set(activity.map((row) => row.usage_details.total)).size,
    ).toBeGreaterThan(10);
    expect(
      activity.some(
        (row) =>
          row.type === "GENERATION" &&
          Object.keys(row.cost_details).length === 0,
      ),
    ).toBe(true);
    expect(activity.some((row) => row.cost_details.total === 0)).toBe(true);
    expect(activity.some((row) => row.level === "ERROR")).toBe(true);
    const runs = activity.filter((row) => row.type === "AGENT");
    const businessHours = runs.filter((row) => {
      const hour = parseClickhouseUTCDateTimeFormat(
        row.start_time,
      ).getUTCHours();
      return hour >= 8 && hour <= 17;
    });
    expect(businessHours.length / runs.length).toBeGreaterThan(0.65);
    const recordedCost = activity.reduce(
      (sum, row) => sum + (row.total_cost ?? 0),
      0,
    );
    expect(recordedCost / runs.length).toBeGreaterThan(0.005);
    expect(recordedCost / runs.length).toBeLessThan(0.05);
    expect(
      agentsMvpApiScenario.flags.some(
        (flag) => flag.flag === "activity-per-day",
      ),
    ).toBe(false);
  });
  it("rejects writes older than the legacy propagation trace-context window", async () => {
    await expect(
      agentsMvpApiScenario.run(context, {
        ...params,
        days: 7,
        "base-url": "https://pr-123.preview.langfuse.com",
      }),
    ).rejects.toThrow("at most six completed UTC days");
  });

  it("resumes without writes and stops when Retry-After exceeds its verification budget", async () => {
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "POST")
        throw new Error("Verification must not write");
      if (url.endsWith("/api/public/projects"))
        return Response.json({ data: [{ id: context.projectId }] });
      return new Response("Rate limited", {
        status: 429,
        headers: { "Retry-After": "721" },
      });
    });
    await expect(
      agentsMvpApiScenario.run(
        { ...context, dryRun: false },
        {
          ...params,
          "base-url": "https://pr-123.preview.langfuse.com",
          "verify-only": true,
          "reference-date": new Date().toISOString().slice(0, 10),
        },
      ),
    ).rejects.toThrow("rate limit exceeds the remaining verification budget");
  });

  it("rejects non-preview destinations and URL credentials before issuing requests", async () => {
    for (const baseUrl of [
      "http://127.0.0.1:3000",
      "http://[::1]",
      "http://169.254.169.254",
      "https://10.0.0.1",
      "https://cloud.langfuse.com",
      "https://pr-123.preview.langfuse.com.evil.example",
      "http://pr-123.preview.langfuse.com",
      "https://user:password@pr-123.preview.langfuse.com",
      "https://pr-123.preview.langfuse.com:444",
      "https://pr-123.preview.langfuse.com/project/other",
    ])
      await expect(
        agentsMvpApiScenario.run(context, { ...params, "base-url": baseUrl }),
      ).rejects.toThrow();
  });

  it("builds ingestion-schema-valid fixtures without writing and preserves deterministic focused links", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-09T23:59:00Z"));
    const result = await agentsMvpApiScenario.run(context, {
      ...params,
      "base-url": "https://pr-123.preview.langfuse.com",
      "reference-date": "2026-12-09",
    });
    expect(result).toMatchObject({
      target: "api",
      dryRun: true,
      counts: {
        traces: 9,
        observations: 41,
        events: 50,
        ingestionEvents: 50,
        splitAliasRows: 6,
        overlappingRows: 2,
        conflictingRows: 1,
        unknownPriceRows: 2,
        zeroPriceRows: 2,
      },
      verified: {},
    });
    expect(result.links).toContain(
      "https://pr-123.preview.langfuse.com/project/7a88fb47-b4e2-43b8-a06c-a5ce950dc53a/agents?agent=Policy%20desk",
    );
    expect(
      result.links.some((link) =>
        link.includes("&observation=agents-api-check-d0-nested-researcher"),
      ),
    ).toBe(true);
    vi.setSystemTime(new Date("2026-12-10T00:01:00Z"));
    const resumed = await agentsMvpApiScenario.run(context, {
      ...params,
      "base-url": "https://pr-123.preview.langfuse.com",
      "reference-date": "2026-12-09",
      "verify-only": true,
    });
    expect(resumed.links).toEqual(result.links);
    await expect(
      agentsMvpApiScenario.run(context, {
        ...params,
        "base-url": "https://pr-123.preview.langfuse.com",
        "verify-only": true,
      }),
    ).rejects.toThrow("--verify-only requires --reference-date");
    await expect(
      agentsMvpApiScenario.run(context, {
        ...params,
        "base-url": "https://pr-123.preview.langfuse.com",
        "reference-date": "2026-12-09",
      }),
    ).rejects.toThrow("New writes require today's UTC --reference-date");
  });
});
