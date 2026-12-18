import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentsMvpApiScenario } from "../../scripts/seeder/scenarios/agents-mvp-api";
import { buildAgentsMvpFixture } from "../../scripts/seeder/scenarios/agents-mvp";
import { parseClickhouseUTCDateTimeFormat } from "../server";
import { type ScenarioContext } from "../../scripts/seeder/scenarios/types";
import { decodeFiltersGeneric } from "../features/filters/filterQueryEncoding";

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
let keyDirectory: string | undefined;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  if (keyDirectory) rmSync(keyDirectory, { recursive: true, force: true });
  keyDirectory = undefined;
});

describe("public Agents preview seed", () => {
  it("retries read and body timeouts within the budget while preserving cancellation and the deadline", async () => {
    vi.useFakeTimers();
    const started = Date.parse("2026-12-10T12:00:00Z");
    vi.setSystemTime(started);
    let reads = 0;
    let mode: "transient" | "deadline" | "canceled" = "transient";
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "POST")
        throw new Error("Verification must not write");
      if (url.endsWith("/api/public/projects"))
        return Response.json({ data: [{ id: context.projectId }] });
      reads++;
      if (mode === "deadline") {
        vi.setSystemTime(started + 720_001);
        throw new DOMException("Read timed out", "TimeoutError");
      }
      if (mode === "canceled") throw new DOMException("Canceled", "AbortError");
      if (reads === 1) throw new DOMException("Read timed out", "TimeoutError");
      if (reads === 2)
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.error(
                new DOMException("Body timed out", "TimeoutError"),
              );
            },
          }),
        );
      return new Response("Rate limited", {
        status: 429,
        headers: { "Retry-After": "721" },
      });
    });
    const options = {
      ...params,
      "base-url": "https://pr-123.preview.langfuse.com",
      "verify-only": true,
      "reference-date": "2026-12-10",
    };
    const outcome = agentsMvpApiScenario
      .run({ ...context, dryRun: false }, options)
      .catch((error) => error as Error);
    await vi.waitFor(() => expect(reads).toBe(1));
    await vi.runOnlyPendingTimersAsync();
    await vi.runOnlyPendingTimersAsync();
    expect(await outcome).toMatchObject({
      message: expect.stringContaining(
        "rate limit exceeds the remaining verification budget",
      ),
    });
    expect(reads).toBe(3);
    mode = "deadline";
    reads = 0;
    vi.setSystemTime(started);
    await expect(
      agentsMvpApiScenario.run({ ...context, dryRun: false }, options),
    ).rejects.toThrow("exceeded its 12-minute budget");
    expect(reads).toBe(1);
    mode = "canceled";
    reads = 0;
    vi.setSystemTime(started);
    await expect(
      agentsMvpApiScenario.run({ ...context, dryRun: false }, options),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(reads).toBe(1);
  });

  it("uses project-bound synthetic credentials and OpenInference boundaries without relabeling unsupported producers", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
    const host = "https://pr-123.preview.langfuse.com";
    const projectId = "synthetic-clean-project";
    const keys = {
      host,
      projectId,
      publicKey: "pk-lf-unit-public",
      secretKey: "sk-lf-unit-secret",
    };
    keyDirectory = mkdtempSync(join(tmpdir(), "agents-api-key-"));
    const keyFile = join(keyDirectory, "key.json");
    writeFileSync(keyFile, JSON.stringify(keys), { mode: 0o600 });
    const logs: string[] = [];
    const events: Array<{
      type: string;
      body: { id: string; metadata: Record<string, string> };
    }> = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("Authorization")).toBe(
        `Basic ${Buffer.from(`${keys.publicKey}:${keys.secretKey}`).toString("base64")}`,
      );
      if (url.endsWith("/api/public/projects"))
        return Response.json({ data: [{ id: projectId }] });
      if (init?.method === "POST") {
        const batch = JSON.parse(String(init.body)).batch as Array<{
          id: string;
          type: string;
          body: { id: string; metadata: Record<string, string> };
        }>;
        events.push(...batch);
        return Response.json(
          {
            successes: batch.map((event) => ({ id: event.id, status: 201 })),
            errors: [],
          },
          { status: 207 },
        );
      }
      return new Response("Rate limited", {
        status: 429,
        headers: { "Retry-After": "721" },
      });
    });
    const options = {
      ...params,
      "base-url": host,
      "api-key-file": keyFile,
      "mvp-cases": true,
      "activity-per-day": 4,
    };
    await expect(
      agentsMvpApiScenario.run(
        {
          ...context,
          projectId,
          dryRun: false,
          log: (message) => logs.push(message),
        },
        options,
      ),
    ).rejects.toThrow("rate limit exceeds the remaining verification budget");
    const metadata = (suffix: string) =>
      events.find(
        (event) => event.body.id === `${context.idPrefix}-d0-${suffix}`,
      )!.body.metadata;
    expect(metadata("sibling-executions-research-one")).toMatchObject({
      "attributes.agent.name": "Researcher",
      "attributes.openinference.span.kind": "AGENT",
      "scope.name": "synthetic-openinference",
    });
    expect(
      metadata("sibling-executions-research-one")[
        "attributes.gen_ai.operation.name"
      ],
    ).toBe("");
    expect(metadata("named-non-runs-unsupported")["scope.name"]).toBe("gen_ai");
    expect(
      metadata("named-non-runs-unsupported")[
        "attributes.openinference.span.kind"
      ],
    ).toBeUndefined();
    expect(
      metadata("conflicting-boundary-conflict")[
        "attributes.openinference.span.kind"
      ],
    ).toBeUndefined();
    expect(metadata("activity-0-run")).toMatchObject({
      "attributes.agent.name": "Policy desk",
      "attributes.openinference.span.kind": "AGENT",
      "scope.name": "synthetic-openinference",
    });
    expect(events.length).toBeGreaterThan(64);
    expect(logs.join("\n")).not.toContain(keys.secretKey);
    expect(logs.join("\n")).not.toContain(keys.publicKey);
    expect(logs.join("\n")).toContain("--api-key-file");
    expect(logs.join("\n")).toContain("--activity-per-day 4");
    await expect(
      agentsMvpApiScenario.run(
        { ...context, projectId },
        { ...options, "activity-per-day": 101 },
      ),
    ).rejects.toThrow("between 0 and 100 for public API seeding");
    for (const mismatch of [
      { host: "https://pr-124.preview.langfuse.com" },
      { projectId: "another-project" },
    ]) {
      writeFileSync(keyFile, JSON.stringify({ ...keys, ...mismatch }));
      await expect(
        agentsMvpApiScenario.run({ ...context, projectId }, options),
      ).rejects.toThrow("must match the preview origin and project");
    }
  });

  it("anchors a named-only trace across UTC buckets and preserves native execution scope", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T12:00:00Z"));
    const options = {
      ...params,
      "mvp-cases": true,
      "reference-date": "2026-12-10",
    };
    const fixture = buildAgentsMvpFixture(context, options);
    expect(fixture.summary.counts).toMatchObject({
      traces: 10,
      observations: 54,
      events: 64,
    });
    const rows = fixture.observations.filter(
      (row) => row.metadata?.fixture === "inferred-two-buckets",
    );
    expect(rows).toHaveLength(13);
    const named = (name: string) =>
      rows.filter((row) =>
        [
          "attributes.agent.name",
          "lc_agent_name",
          "attributes.gen_ai.agent.name",
        ].some((key) => row.metadata?.[key] === name),
      );
    expect(named("Researcher")).toHaveLength(10);
    expect(named("Planner")).toHaveLength(2);
    expect(
      new Set(named("Researcher").map((row) => row.start_time.slice(0, 10))),
    ).toEqual(new Set(["2026-12-08", "2026-12-09"]));
    expect(
      rows.some(
        (row) =>
          row.metadata?.["attributes.gen_ai.operation.name"] ||
          row.metadata?.["attributes.openinference.span.kind"] === "AGENT",
      ),
    ).toBe(false);
    const explicit = fixture.events.filter(
      (row) =>
        row.span_id ===
          `${context.idPrefix}-d0-sibling-executions-research-one` ||
        row.span_id ===
          `${context.idPrefix}-d0-sibling-executions-research-two`,
    );
    expect(explicit.map((row) => row.scope_name)).toEqual([
      "pydantic-ai",
      "pydantic-ai",
    ]);
    expect(
      fixture.events.find(
        (row) =>
          row.span_id === `${context.idPrefix}-d0-named-non-runs-unsupported`,
      )?.scope_name,
    ).toBe("gen_ai");
    expect(rows.some((row) => row.total_cost === 0)).toBe(true);
    expect(
      rows.some((row) => row.type === "GENERATION" && row.total_cost === null),
    ).toBe(true);
    const repeatedRuns = new URL(
      fixture.summary.links.find(
        (link) =>
          link.includes("filter=") && link.includes("sibling-executions"),
      )!,
    );
    expect(
      decodeFiltersGeneric(repeatedRuns.searchParams.get("filter")!),
    ).toEqual([
      {
        column: "traceId",
        type: "string",
        operator: "=",
        value: `${context.idPrefix}-d0-sibling-executions`,
      },
    ]);
    expect(repeatedRuns.searchParams.get("dateRange")).toBe(
      `${Date.parse("2026-12-09T00:00:00Z")}-${Date.parse("2026-12-10T00:00:00Z") - 1}`,
    );
    vi.setSystemTime(new Date("2026-12-12T12:00:00Z"));
    expect(buildAgentsMvpFixture(context, options).summary.links).toEqual(
      fixture.summary.links,
    );
    expect(
      buildAgentsMvpFixture(context, {
        ...params,
        "reference-date": "2026-12-10",
      }).summary.counts,
    ).toMatchObject({ traces: 9, observations: 41, events: 50 });
  });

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
  });
  it("adds multi-agent workflows with complete parent chains without changing the baseline", () => {
    const anchor = Date.parse("2026-12-10T00:00:00Z");
    const baseline = buildAgentsMvpFixture(context, params, anchor);
    const fixture = buildAgentsMvpFixture(
      context,
      { ...params, "workflows-per-day": 200 },
      anchor,
    );
    const rows = fixture.observations.filter(
      (row) => row.metadata?.fixture === "workflow",
    );
    const ids = new Set(rows.map((row) => row.id));
    const time = (value: string | null | undefined) =>
      parseClickhouseUTCDateTimeFormat(value ?? "").getTime();
    for (const row of rows) {
      expect(time(row.end_time)).toBeGreaterThan(time(row.start_time));
      if (row.parent_observation_id)
        expect(ids.has(row.parent_observation_id)).toBe(true);
    }
    // A handoff is an agent start whose tool parent belongs to another agent start.
    const byId = new Map(rows.map((row) => [row.id, row]));
    const handoffs = rows.filter(
      (row) =>
        row.type === "AGENT" &&
        byId.get(row.parent_observation_id ?? "")?.type === "TOOL",
    );
    expect(new Set(handoffs.map((row) => row.name)).size).toBeGreaterThan(6);
    expect(
      fixture.observations
        .filter((row) => row.metadata?.fixture !== "workflow")
        .map((row) => [row.id, row.start_time]),
    ).toEqual(baseline.observations.map((row) => [row.id, row.start_time]));
  });
  it("showcases inferred, mixed and repeated runs in the default demo", () => {
    const { observations, traces, events, summary } = buildAgentsMvpFixture(
      context,
      { ...params, showcase: true },
      Date.parse("2026-12-10T00:00:00Z"),
    );
    const sessionId = summary.sessionIds[0];
    const turns = traces.filter((row) => row.session_id === sessionId);
    expect(turns.length).toBeGreaterThan(1);
    expect(new Set(turns.map((row) => row.user_id)).size).toBe(1);
    expect(
      events.some(
        (row) =>
          row.session_id === sessionId &&
          row.prompt_name &&
          row.type === "GENERATION",
      ),
    ).toBe(true);
    expect(summary.counts.scores).toBe(traces.length);
    const runCounts = (agent: string) => {
      const byTrace = new Map<string, number>();
      for (const row of observations) {
        if (!row.trace_id || !Object.values(row.metadata ?? {}).includes(agent))
          continue;
        const recorded =
          row.metadata?.["attributes.openinference.span.kind"] === "AGENT";
        byTrace.set(
          row.trace_id,
          (byTrace.get(row.trace_id) ?? 0) + Number(recorded),
        );
      }
      return new Set(byTrace.values());
    };
    expect(runCounts("Help center")).toEqual(new Set([0]));
    expect(runCounts("Support triage")).toEqual(new Set([0, 1]));
    expect(runCounts("Knowledge search").has(2)).toBe(true);

    const latest = observations.filter((row) =>
      row.trace_id?.endsWith("-d0-demo-activity-1"),
    );
    const boundary = latest.find(
      (row) =>
        row.type === "AGENT" &&
        Object.values(row.metadata ?? {}).includes("Help center"),
    );
    expect(boundary).toBeDefined();
    const step = latest.find(
      (row) =>
        row.parent_observation_id === boundary?.id && row.type === "SPAN",
    );
    const calls = latest.filter(
      (row) => row.parent_observation_id === step?.id,
    );
    expect(new Set(calls.map((row) => row.type))).toEqual(
      new Set(["GENERATION", "TOOL"]),
    );
    expect(
      calls.flatMap((row) => Object.values(row.metadata ?? {})),
    ).not.toContain("Help center");
  });

  it("adds recent deterministic handoffs and conservative negative controls without changing the baseline", () => {
    const anchor = Date.parse("2026-12-10T00:00:00Z");
    const baseline = buildAgentsMvpFixture(context, params, anchor);
    const fixture = buildAgentsMvpFixture(
      context,
      { ...params, "relations-demo": true },
      anchor,
    );
    const demo = fixture.observations.filter(
      (row) => row.metadata?.fixture === "relations-demo",
    );
    expect(fixture.summary.counts).toMatchObject({
      traces: 17,
      observations: 109,
      events: 126,
      relationsDemoTraces: 8,
      conflictingRows: 2,
    });
    const signature = (row: (typeof demo)[number]) => [
      row.id,
      row.start_time,
      row.end_time,
      row.parent_observation_id,
      row.metadata,
      row.cost_details,
    ];
    expect(
      fixture.observations
        .filter((row) => row.metadata?.fixture !== "relations-demo")
        .map(signature),
    ).toEqual(baseline.observations.map(signature));
    const repeat = buildAgentsMvpFixture(
      context,
      { ...params, "relations-demo": true },
      anchor,
    );
    expect(demo.map(signature)).toEqual(
      repeat.observations
        .filter((row) => row.metadata?.fixture === "relations-demo")
        .map(signature),
    );
    const latestBaseline = Math.max(
      ...baseline.observations.map((row) =>
        parseClickhouseUTCDateTimeFormat(row.start_time).getTime(),
      ),
    );
    for (const row of demo) {
      expect(
        parseClickhouseUTCDateTimeFormat(row.start_time).getTime(),
      ).toBeGreaterThan(latestBaseline);
      expect(
        parseClickhouseUTCDateTimeFormat(row.end_time!).getTime(),
      ).toBeLessThan(anchor);
    }
    const node = (suffix: string) =>
      demo.find((row) => row.id === `${context.idPrefix}-d0-${suffix}`)!;
    expect(node("relations-support-0-researcher").parent_observation_id).toBe(
      node("relations-support-0-research-tool").id,
    );
    expect(
      node("relations-support-0-research-tool").parent_observation_id,
    ).toBe(node("relations-support-0-search").id);
    expect(node("relations-support-0-review").parent_observation_id).toBe(
      node("relations-support-0-review-tool").id,
    );
    expect(node("relations-siblings-search").parent_observation_id).toBe(
      node("relations-siblings-triage").parent_observation_id,
    );
    expect(node("relations-conflict-conflict").metadata).toMatchObject({
      "attributes.agent.name": "Researcher",
      lc_agent_name: "Quality reviewer",
    });
    expect(
      demo.some(
        (row) =>
          row.id === node("relations-missing-planner").parent_observation_id,
      ),
    ).toBe(false);
    const recognized = fixture.events.filter(
      (row) =>
        row.metadata_values[row.metadata_names.indexOf("fixture")] ===
          "relations-demo" && row.type === "AGENT",
    );
    expect(recognized.every((row) => row.scope_name === "pydantic-ai")).toBe(
      true,
    );
    expect(
      new Set(
        demo
          .filter((row) => row.type === "AGENT")
          .map(
            (row) =>
              parseClickhouseUTCDateTimeFormat(row.end_time!).getTime() -
              parseClickhouseUTCDateTimeFormat(row.start_time).getTime(),
          ),
      ).size,
    ).toBeGreaterThan(3);
    expect(demo.some((row) => row.total_cost === 0)).toBe(true);
    expect(
      demo.some((row) => row.type === "GENERATION" && row.total_cost === null),
    ).toBe(true);
    expect(demo.some((row) => (row.total_cost ?? 0) > 0)).toBe(true);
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
        overlappingRows: 13,
        syntheticBoundaryRows: 12,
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
