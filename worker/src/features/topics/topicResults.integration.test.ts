import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TopicAssignment, TopicSummary } from "@langfuse/shared/topics";
import {
  ensureDefaultTopicFacets,
  selectTopicMapMatches,
  selectTopicTracePreview,
  TRACE_SPAN_MARGIN_MS,
  topicMatchingTraceIdsQuery,
  writeTopicAssignments,
  writeTopicSummaries,
} from "@langfuse/shared/topics/server";
import {
  createEvent,
  createEventsCh,
  getTopicResultCounts,
  listCurrentTopicAssignments,
  listCurrentTopicSummaries,
  type TopicResultCondition,
  type TopicResultCursor,
} from "@langfuse/shared/src/server";
import { clickhouseClient } from "@langfuse/shared/src/server/clickhouse";
import { prisma } from "@langfuse/shared/src/db";
import { EvalTargetObject } from "@langfuse/shared";
import { getDeterministicSamplingValue } from "../evaluation/deterministicSampling";

describe("current Topics summaries and assignments", () => {
  const orgId = randomUUID();
  const projectId = randomUUID();
  const window = {
    from: new Date("2026-10-01T00:00:00.000Z"),
    to: new Date("2026-10-08T00:00:00.000Z"),
  };
  const traces = {
    assigned: `t1-${randomUUID()}`,
    stale: `t2-${randomUUID()}`,
    outlier: `t3-${randomUUID()}`,
    insufficient: `t4-${randomUUID()}`,
    empty: `t4b-${randomUUID()}`,
    tooLarge: `t4c-${randomUUID()}`,
    unpublished: `t5-${randomUUID()}`,
    internal: `t6-${randomUUID()}`,
  };
  let issues = "";
  let intent = "";
  let publishedRunId = "";

  const summary = (
    traceId: string,
    facetId: string,
    day: number,
    overrides: Partial<TopicSummary> = {},
  ): TopicSummary => ({
    projectId,
    facetId,
    facetVersion: 1,
    traceId,
    sessionId: null,
    triggerType: "rule",
    ruleIds: [],
    executionId: null,
    environment: "production",
    traceName: "checkout",
    unitStartTime: `2026-10-0${day}T12:00:00.000Z`,
    state: "complete",
    summary: `Refund REQUEST for trace ${traceId}`,
    embedding: [1, ...Array<number>(255).fill(0)],
    transcriptId: "t",
    transcriptVersion: "v",
    transcriptBytes: 0,
    summaryModel: "test",
    embeddingModel: "test",
    providedUsageDetails: {},
    usageDetails: {},
    providedCostDetails: {},
    costDetails: {},
    createdAt: `2026-10-0${day}T13:00:00.000Z`,
    metadata: {},
    ...overrides,
  });

  const assignment = (
    source: TopicSummary,
    overrides: Partial<TopicAssignment> = {},
  ): TopicAssignment => ({
    projectId,
    facetId: source.facetId,
    facetVersion: source.facetVersion,
    traceId: source.traceId,
    sessionId: source.sessionId,
    environment: source.environment,
    traceName: source.traceName,
    unitStartTime: source.unitStartTime,
    summaryProcessedAt: source.createdAt,
    runId: publishedRunId,
    ruleId: null,
    topicId: "topic-refunds",
    topicVersionId: "topic-refunds-v1",
    distance: 0.1,
    runnerUpDistance: 0.2,
    origin: "initial",
    coordinates: null,
    createdAt: "2026-10-07T00:00:00.000Z",
    ...overrides,
  });

  const base = {
    projectId,
    window,
    orderBy: "timestamp.desc" as const,
    limit: 50,
  };
  const summaries = (
    conditions: TopicResultCondition[] = [],
    overrides: Partial<Parameters<typeof listCurrentTopicSummaries>[0]> = {},
  ) =>
    listCurrentTopicSummaries({
      ...base,
      facetIds: [issues, intent],
      conditions,
      truncateSummaries: false,
      ...overrides,
    });
  const keys = (result: { rows: { traceId: string; facetId: string }[] }) =>
    result.rows.map((row) => [row.traceId, row.facetId]);
  const traceIds = (result: { rows: { traceId: string }[] }) =>
    result.rows.map((row) => row.traceId);

  beforeAll(async () => {
    await prisma.organization.create({
      data: {
        id: orgId,
        name: "Topic traces test",
        projects: { create: [{ id: projectId, name: "Topic traces" }] },
      },
    });
    const facets = await ensureDefaultTopicFacets(projectId);
    [issues, intent] = facets.map((facet) => facet.id);
    // The first run is published: the newest completed one.
    const runs = await Promise.all(
      ["completed", "running", "completed"].map((status, index) =>
        prisma.topicClusteringRun.create({
          data: {
            projectId,
            facetId: issues,
            facetVersion: 1,
            status,
            createdAt: new Date(Date.UTC(2026, 9, 7 - index)),
          },
        }),
      ),
    );
    publishedRunId = runs[0].id;

    const assigned = summary(traces.assigned, issues, 6);
    const staleOld = summary(traces.stale, issues, 5);
    const stale = { ...staleOld, createdAt: "2026-10-06T00:00:00.000Z" };
    const outlier = summary(traces.outlier, issues, 4, {
      summary: "Long summary. ".repeat(50),
    });
    const unpublished = summary(traces.unpublished, issues, 2);
    await writeTopicSummaries([
      assigned,
      summary(traces.assigned, intent, 6, {
        state: "not_applicable",
        summary: "",
      }),
      staleOld,
      stale,
      outlier,
      summary(traces.insufficient, issues, 3, {
        state: "insufficient_input",
        summary: "",
        sessionId: "session-1",
        traceName: "Überprüfung",
      }),
      summary(traces.empty, issues, 3, {
        unitStartTime: "2026-10-03T11:00:00.000Z",
        state: "empty_input",
        summary: "",
      }),
      summary(traces.tooLarge, issues, 3, {
        unitStartTime: "2026-10-03T10:00:00.000Z",
        state: "input_too_large",
        summary: "",
      }),
      unpublished,
      summary(traces.internal, issues, 1, {
        environment: "llm-as-a-judge",
      }),
    ]);
    await writeTopicAssignments([
      assignment(assigned),
      assignment(staleOld),
      assignment(outlier, {
        topicId: null,
        topicVersionId: null,
        createdAt: "2026-10-07T12:00:00.000Z",
      }),
      assignment(unpublished, { runId: runs[1].id }),
      // Assignments of an older completed run are retired: neither listed nor counted.
      assignment(unpublished, {
        runId: runs[2].id,
        topicId: "topic-retired",
        topicVersionId: "topic-retired-v1",
      }),
      assignment(outlier, {
        runId: runs[2].id,
        topicId: "topic-retired",
        topicVersionId: "topic-retired-v1",
        createdAt: "2026-10-06T00:00:00.000Z",
      }),
    ]);
  });

  afterAll(async () => {
    for (const table of ["topic_facet_summaries", "topic_assignments"])
      await clickhouseClient().command({
        query: `DELETE FROM ${table} WHERE project_id = {projectId:String}`,
        query_params: { projectId },
        clickhouse_settings: { mutations_sync: "1" },
      });
    await prisma.organization.deleteMany({ where: { id: orgId } });
  });

  it("lists each trace's current summary per facet", async () => {
    const result = await summaries();
    expect(keys(result)).toEqual([
      [traces.assigned, [issues, intent].sort().reverse()[0]],
      [traces.assigned, [issues, intent].sort()[0]],
      [traces.stale, issues],
      [traces.outlier, issues],
      [traces.insufficient, issues],
      [traces.empty, issues],
      [traces.tooLarge, issues],
      [traces.unpublished, issues],
    ]);
    expect(
      result.rows.find((row) => row.traceId === traces.stale),
    ).toMatchObject({
      createdAt: new Date("2026-10-06T00:00:00.000Z"),
      state: "complete",
    });
    expect(
      result.rows.find((row) => row.traceId === traces.insufficient),
    ).toMatchObject({ state: "insufficient_input", traceName: "Überprüfung" });
    expect(
      result.rows.find((row) => row.traceId === traces.empty),
    ).toMatchObject({ state: "empty_input" });
    expect(
      result.rows.find((row) => row.traceId === traces.tooLarge),
    ).toMatchObject({ state: "input_too_large" });
  });

  it("truncates long summaries and flags them", async () => {
    const rows = (await summaries([], { truncateSummaries: true })).rows;
    const long = rows.find((row) => row.traceId === traces.outlier);
    expect(long).toMatchObject({ summaryTruncated: true });
    expect(long?.summary).toHaveLength(500);
    expect(
      rows.filter((row) => row.summaryTruncated).map((row) => row.traceId),
    ).toEqual([traces.outlier]);
  });

  it("filters summaries by their current assignment only", async () => {
    const byAssignment = (condition: TopicResultCondition) =>
      summaries([condition]).then(keys);
    expect(
      await byAssignment({
        column: "topicId",
        match: { operator: "any of", values: ["topic-refunds"] },
      }),
    ).toEqual([[traces.assigned, issues]]);
    expect(
      await byAssignment({
        column: "assignmentStatus",
        match: { operator: "any of", values: ["awaiting_map", "outlier"] },
      }),
    ).toEqual([
      [traces.stale, issues],
      [traces.outlier, issues],
      [traces.unpublished, issues],
    ]);
  });

  it("lists assignments of the published run for the current summary", async () => {
    const result = await listCurrentTopicAssignments({
      ...base,
      facetIds: [issues, intent],
      conditions: [],
    });
    expect(result.rows).toEqual([
      expect.objectContaining({
        traceId: traces.assigned,
        facetId: issues,
        status: "assigned",
        topicId: "topic-refunds",
        topicVersionId: "topic-refunds-v1",
        runId: publishedRunId,
        createdAt: new Date("2026-10-07T00:00:00.000Z"),
      }),
      expect.objectContaining({
        traceId: traces.outlier,
        status: "outlier",
        topicId: null,
        createdAt: new Date("2026-10-07T12:00:00.000Z"),
      }),
    ]);

    const filteredByCreatedAt = await listCurrentTopicAssignments({
      ...base,
      facetIds: [issues, intent],
      conditions: [
        {
          column: "createdAt",
          match: {
            operator: ">=",
            value: new Date("2026-10-07T06:00:00.000Z"),
          },
        },
      ],
    });
    expect(traceIds(filteredByCreatedAt)).toEqual([traces.outlier]);
  });

  it("filters summary attributes", async () => {
    expect(
      traceIds(
        await summaries([
          {
            column: "state",
            match: { operator: "any of", values: ["complete"] },
          },
          {
            column: "timestamp",
            match: { operator: ">=", value: new Date("2026-10-04") },
          },
          {
            column: "traceId",
            match: { operator: "none of", values: [traces.stale] },
          },
        ]),
      ),
    ).toEqual([traces.assigned, traces.outlier]);
    expect(
      keys(
        await summaries([
          {
            column: "state",
            match: { operator: "any of", values: ["not_applicable"] },
          },
        ]),
      ),
    ).toEqual([[traces.assigned, intent]]);
    expect(
      traceIds(
        await summaries([
          {
            column: "state",
            match: {
              operator: "any of",
              values: ["empty_input", "input_too_large"],
            },
          },
        ]),
      ),
    ).toEqual([traces.empty, traces.tooLarge]);
  });

  it("pages trace and facet rows with a keyset cursor", async () => {
    const first = await summaries([], { limit: 1 });
    const second = await summaries([], { limit: 1, cursor: first.next });
    expect([...keys(first), ...keys(second)]).toEqual(
      keys(await summaries([], { limit: 2 })),
    );
    expect(second.rows[0].traceId).toBe(traces.assigned);
    const last = await summaries([], {
      limit: 1,
      orderBy: "timestamp.asc",
    });
    expect(traceIds(last)).toEqual([traces.unpublished]);
    expect(await summaries([], { facetIds: [] })).toEqual({ rows: [] });
  });

  it("lists unassigned summaries with their current assignment", async () => {
    const result = await summaries([{ column: "assigned", match: false }], {
      includeAssignment: true,
    });
    expect(
      result.rows.map((row) => [row.traceId, row.assignment?.status]),
    ).toEqual([
      [traces.assigned, "not_applicable"],
      [traces.stale, "awaiting_map"],
      [traces.outlier, "outlier"],
      [traces.insufficient, "insufficient_input"],
      [traces.empty, "empty_input"],
      [traces.tooLarge, "input_too_large"],
      [traces.unpublished, "awaiting_map"],
    ]);
  });

  it("counts traces per facet and topic in the window", async () => {
    const [issuesCounts, intentCounts] = await getTopicResultCounts({
      projectId,
      window,
      facets: [
        { facetId: issues, version: 1, runId: publishedRunId },
        { facetId: intent, version: 1, runId: null },
      ],
    });
    expect(issuesCounts).toMatchObject({
      total: 7,
      usable: 4,
      insufficientInput: 1,
      emptyInput: 1,
      inputTooLarge: 1,
      assigned: 2,
      outliers: 1,
      topics: [{ topicId: "topic-refunds", count: 2 }],
    });
    expect(intentCounts).toMatchObject({
      total: 1,
      notApplicable: 1,
      insufficientInput: 0,
      emptyInput: 0,
      inputTooLarge: 0,
    });
  });

  it("previews distinct matching traces at the live rate and estimates reusable results before limiting examples", async () => {
    const projectId = randomUUID();
    const ids = Array.from({ length: 8 }, (_, i) => `preview-${i}`).sort(
      (a, b) =>
        getDeterministicSamplingValue(a) - getDeterministicSamplingValue(b),
    );
    const startTime = new Date("2026-10-02T12:00:00.123Z");
    const event = (
      traceId: string,
      overrides: Parameters<typeof createEvent>[0] = {},
    ) =>
      createEvent({
        project_id: projectId,
        trace_id: traceId,
        trace_name: "checkout",
        tags: ["refund"],
        start_time: startTime,
        ...overrides,
      });
    const beforeWindow = new Date(window.from.getTime() - 1);
    await createEventsCh([
      ...ids.map((id) => event(id)),
      event(ids[0], { start_time: beforeWindow }),
      event("before-only", { start_time: beforeWindow }),
      event(ids[0], { start_time: new Date(startTime.getTime() + 1000) }),
      event("split", { tags: [] }),
      event("split", { trace_name: "", name: "checkout", is_app_root: true }),
      event("internal", { environment: "topics-internal" }),
      event("outside", { start_time: window.to }),
      event("other", { project_id: randomUUID() }),
      event(""),
    ]);
    await writeTopicSummaries([
      summary(ids[0], issues, 2, {
        projectId,
        unitStartTime: beforeWindow.toISOString(),
      }),
      summary(ids[1], issues, 2, { projectId }),
      summary(ids[2], issues, 2, { projectId, embeddingModel: "old" }),
      summary(ids[3], issues, 2, { projectId }),
      summary(ids[0], intent, 2, { projectId, facetVersion: 2 }),
      summary(ids[1], intent, 2, { projectId: randomUUID() }),
    ]);
    const input = {
      projectId,
      window,
      filter: [
        {
          column: "traceName",
          type: "stringOptions",
          operator: "any of",
          value: ["checkout"],
        },
        {
          column: "tags",
          type: "stringOptions",
          operator: "any of",
          value: ["refund"],
        },
      ],
      // The worker uses a strict cutoff: the trace at the threshold is out.
      sampling: getDeterministicSamplingValue(ids[3]),
      facets: [
        { facetId: issues, version: 1 },
        { facetId: intent, version: 1 },
      ],
      embeddingConfig: { embeddingModel: "test", embeddingDimensions: 256 },
    } satisfies Parameters<typeof selectTopicTracePreview>[0];
    const result = await selectTopicTracePreview({ ...input, sampleLimit: 3 });
    expect(result).toEqual({
      matchedTraceCount: ids.length,
      // Estimated from the rate; examples and coverage use the exact cutoff.
      sampledTraceCount: Math.round(ids.length * input.sampling),
      traces: expect.arrayContaining(
        ids.slice(0, 3).map((traceId) => ({ traceId, startTime })),
      ),
      coverage: [
        { facetId: issues, version: 1, summarizedCount: 2 },
        { facetId: intent, version: 1, summarizedCount: 0 },
      ],
    });
    expect(await selectTopicTracePreview({ ...input, sampleLimit: 1 })).toEqual(
      {
        ...result,
        traces: result.traces.slice(0, 1),
      },
    );
    expect(
      await selectTopicTracePreview({
        ...input,
        sampling: getDeterministicSamplingValue(ids[0]),
        sampleLimit: 5,
        facets: [],
      }),
    ).toEqual({
      matchedTraceCount: ids.length,
      sampledTraceCount: Math.round(
        ids.length * getDeterministicSamplingValue(ids[0]),
      ),
      traces: [],
      coverage: [],
    });
    expect(
      await selectTopicTracePreview({
        projectId,
        window,
        filter: input.filter,
      }),
    ).toEqual({
      matchedTraceCount: ids.length,
      sampledTraceCount: ids.length,
      traces: [],
      coverage: [],
    });
    // Dispatch treats an absent trace name as "", even on a named root.
    expect(
      await selectTopicTracePreview({
        projectId,
        window,
        filter: [
          { column: "Trace Name", type: "string", operator: "=", value: "" },
        ],
        sampleLimit: 1,
      }),
    ).toMatchObject({ traces: [{ traceId: "split", startTime }] });
  });

  it("keeps only traces a tracing filter matches in each batch", async () => {
    await createEventsCh(
      [
        [traces.assigned, "2026-10-06T12:00:00.000Z", "session-a"],
        [traces.outlier, "2026-10-04T12:00:00.000Z", "session-b"],
      ].map(([traceId, startTime, sessionId]) =>
        createEvent({
          project_id: projectId,
          trace_id: traceId,
          session_id: sessionId,
          start_time: new Date(startTime).getTime() * 1000,
        }),
      ),
    );
    const bySession = (sessionId: string) =>
      summaries([], {
        facetIds: [issues],
        traceFilter: ({ from, to, traceIds: batchTraceIds }) =>
          topicMatchingTraceIdsQuery(
            {
              projectId,
              filter: [
                {
                  column: "sessionId",
                  type: "string",
                  operator: "=",
                  value: sessionId,
                },
              ],
              from,
              to: new Date(to.getTime() + TRACE_SPAN_MARGIN_MS),
              traceIds: batchTraceIds,
            },
            prisma,
          ),
      });

    expect(traceIds(await bySession("session-a"))).toEqual([traces.assigned]);
    expect(traceIds(await bySession("session-b"))).toEqual([traces.outlier]);
    expect(traceIds(await bySession("session-none"))).toEqual([]);
  });

  it("highlights only the map's cohort traces a tracing filter matches", async () => {
    const sessionId = `map-${randomUUID()}`;
    await createEventsCh(
      [
        [traces.assigned, "2026-10-06T12:00:00.000Z", sessionId],
        [traces.outlier, "2026-10-04T12:00:00.000Z", `other-${sessionId}`],
        // Matches, but belongs to another run's map.
        [traces.unpublished, "2026-10-02T12:00:00.000Z", sessionId],
      ].map(([traceId, startTime, session]) =>
        createEvent({
          project_id: projectId,
          trace_id: traceId,
          session_id: session,
          start_time: new Date(startTime).getTime() * 1000,
        }),
      ),
    );

    expect(
      await selectTopicMapMatches(
        {
          projectId,
          runId: publishedRunId,
          facet: { facetId: issues, version: 1 },
          timeRange: window,
          filter: [
            {
              column: "sessionId",
              type: "string",
              operator: "=",
              value: sessionId,
            },
          ],
        },
        prisma,
      ),
    ).toEqual([traces.assigned]);
  });

  it("returns short pages with a cursor when the candidate budget runs out", async () => {
    const awaiting: TopicResultCondition[] = [
      {
        column: "assignmentStatus",
        match: { operator: "any of", values: ["awaiting_map"] },
      },
    ];
    const pages: string[][][] = [];
    let cursor: TopicResultCursor | undefined;
    do {
      const page = await summaries(awaiting, {
        limit: 10,
        cursor,
        scan: { batchSize: 1, maxBatches: 1 },
      });
      pages.push(keys(page));
      cursor = page.next;
    } while (cursor && pages.length < 20);
    // Budgeted pages can be empty, but together they list every row exactly once.
    expect(pages.some((page) => page.length === 0)).toBe(true);
    expect(pages.flat()).toEqual(keys(await summaries(awaiting)));
  });
});

describe("current Topics results with several rules sharing a facet", () => {
  const orgId = randomUUID();
  const projectId = randomUUID();
  const window = {
    from: new Date("2026-10-01T00:00:00.000Z"),
    to: new Date("2026-10-08T00:00:00.000Z"),
  };
  const [both, firstOnly, resummarized, sampled] = [
    `t1-${randomUUID()}`,
    `t2-${randomUUID()}`,
    `t3-${randomUUID()}`,
    `t4-${randomUUID()}`,
  ];
  let facetId = "";
  const runIds: string[] = [];
  const ruleIds: string[] = [];
  // A separate window where Support, Billing and a snapshot each own traces.
  const isolationWindow = {
    from: new Date("2026-10-20T00:00:00.000Z"),
    to: new Date("2026-10-21T00:00:00.000Z"),
  };
  const [supportOnly, billingOnly, shared, billingAwaiting, snapshotOnly] = [
    "support",
    "billing",
    "shared",
    "awaiting",
    "snapshot",
  ].map((name) => `${name}-${randomUUID()}`);
  const snapshotExecutionId = randomUUID();
  const snapshotRunId = randomUUID();

  beforeAll(async () => {
    await prisma.organization.create({
      data: {
        id: orgId,
        name: "Topic rules test",
        projects: { create: [{ id: projectId, name: "Topic rules" }] },
      },
    });
    facetId = (await ensureDefaultTopicFacets(projectId))[0].id;
    for (const [index, name] of ["Support", "Billing"].entries()) {
      const rule = await prisma.evaluationRule.create({
        data: {
          projectId,
          name,
          targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
          filter: [],
          sampling: 1,
          delay: 0,
          createdAt: new Date(Date.UTC(2026, 9, 1 + index)),
          assignments: { create: [{ projectId, evaluatorId: facetId }] },
        },
      });
      const run = await prisma.topicClusteringRun.create({
        data: {
          projectId,
          facetId,
          facetVersion: 1,
          status: "completed",
          ruleId: rule.id,
        },
      });
      runIds.push(run.id);
      ruleIds.push(rule.id);
    }
    const summary = (traceId: string, day: number): TopicSummary => ({
      projectId,
      facetId,
      facetVersion: 1,
      traceId,
      sessionId: null,
      triggerType: "rule",
      ruleIds: [],
      executionId: null,
      environment: "production",
      traceName: "checkout",
      unitStartTime: `2026-10-0${day}T12:00:00.000Z`,
      state: "complete",
      summary: `Summary of ${traceId}`,
      embedding: [1, ...Array<number>(255).fill(0)],
      transcriptId: "t",
      transcriptVersion: "v",
      transcriptBytes: 0,
      summaryModel: "test",
      embeddingModel: "test",
      providedUsageDetails: {},
      usageDetails: {},
      providedCostDetails: {},
      costDetails: {},
      createdAt: `2026-10-0${day}T13:00:00.000Z`,
      metadata: {},
    });
    const assign = (
      source: TopicSummary,
      runId: string,
      topicId: string,
    ): TopicAssignment => ({
      projectId,
      facetId,
      facetVersion: 1,
      traceId: source.traceId,
      sessionId: null,
      environment: source.environment,
      traceName: source.traceName,
      unitStartTime: source.unitStartTime,
      summaryProcessedAt: source.createdAt,
      runId,
      ruleId: null,
      topicId,
      topicVersionId: `${topicId}-v1`,
      distance: 0.1,
      runnerUpDistance: 0.2,
      origin: "initial",
      coordinates: null,
      createdAt: "2026-10-07T00:00:00.000Z",
    });
    const [bothSummary, firstOnlySummary] = [
      summary(both, 6),
      summary(firstOnly, 5),
    ];
    // Outside `window`: a snapshot re-summarized this trace after Support placed it online, without rule ids.
    const resummarizedSummary: TopicSummary = {
      ...summary(resummarized, 9),
      triggerType: "snapshot",
      executionId: randomUUID(),
    };
    // Support's fit sampled this trace although its summary names no rule.
    const sampledSummary = summary(sampled, 9);
    await writeTopicSummaries([
      bothSummary,
      firstOnlySummary,
      resummarizedSummary,
      sampledSummary,
    ]);
    await writeTopicAssignments([
      assign(bothSummary, runIds[0], "topic-support"),
      assign(bothSummary, runIds[1], "topic-billing"),
      assign(firstOnlySummary, runIds[0], "topic-support"),
      {
        ...assign(resummarizedSummary, runIds[0], "topic-support"),
        ruleId: ruleIds[0],
        origin: "online",
      },
      {
        ...assign(sampledSummary, runIds[0], "topic-support"),
        ruleId: ruleIds[0],
      },
      // Billing assigned an older summary of this trace: awaiting its map there.
      {
        ...assign(firstOnlySummary, runIds[1], "topic-billing"),
        summaryProcessedAt: "2026-10-05T01:00:00.000Z",
      },
    ]);

    const isolated = (traceId: string, rules: string[]): TopicSummary => ({
      ...summary(traceId, 9),
      unitStartTime: "2026-10-20T12:00:00.000Z",
      createdAt: "2026-10-20T13:00:00.000Z",
      ruleIds: rules,
    });
    const [support, billing, both2, awaiting] = [
      isolated(supportOnly, [ruleIds[0]]),
      isolated(billingOnly, [ruleIds[1]]),
      isolated(shared, ruleIds),
      isolated(billingAwaiting, [ruleIds[1]]),
    ];
    const snapshot: TopicSummary = {
      ...isolated(snapshotOnly, []),
      triggerType: "snapshot",
      executionId: snapshotExecutionId,
    };
    await writeTopicSummaries([support, billing, both2, awaiting, snapshot]);
    const owned = (source: TopicSummary, rule: number, topicId: string) => ({
      ...assign(source, runIds[rule], topicId),
      ruleId: ruleIds[rule],
    });
    await writeTopicAssignments([
      owned(support, 0, "topic-support"),
      owned(both2, 0, "topic-support"),
      owned(billing, 1, "topic-billing"),
      owned(both2, 1, "topic-billing"),
      assign(snapshot, snapshotRunId, "topic-snapshot"),
    ]);
  });

  afterAll(async () => {
    for (const table of ["topic_facet_summaries", "topic_assignments"])
      await clickhouseClient().command({
        query: `DELETE FROM ${table} WHERE project_id = {projectId:String}`,
        query_params: { projectId },
        clickhouse_settings: { mutations_sync: "1" },
      });
    await prisma.organization.deleteMany({ where: { id: orgId } });
  });

  it("lists each rule's assignment and pages them one row at a time without gaps", async () => {
    const input = {
      projectId,
      window,
      facetIds: [facetId],
      conditions: [],
      orderBy: "timestamp.desc" as const,
    };
    const rows = (result: {
      rows: { traceId: string; topicId: string | null }[];
    }) => result.rows.map((row) => [row.traceId, row.topicId]);
    const all = await listCurrentTopicAssignments({ ...input, limit: 50 });
    expect(rows(all).sort()).toEqual(
      [
        [both, "topic-support"],
        [both, "topic-billing"],
        [firstOnly, "topic-support"],
      ].sort(),
    );
    const paged: (string | null)[][] = [];
    let cursor: TopicResultCursor | undefined;
    do {
      const page = await listCurrentTopicAssignments({
        ...input,
        limit: 1,
        cursor,
      });
      paged.push(...rows(page));
      cursor = page.next;
    } while (cursor && paged.length < 10);
    expect(paged).toEqual(rows(all));
  });

  it("keeps a live map's online trace after a snapshot re-summarizes it", async () => {
    const result = await listCurrentTopicSummaries({
      projectId,
      window: {
        from: new Date("2026-10-09T00:00:00.000Z"),
        to: new Date("2026-10-10T00:00:00.000Z"),
      },
      facetIds: [facetId],
      conditions: [],
      orderBy: "timestamp.desc",
      limit: 50,
      publishedRunIds: [runIds[0]],
      summaryScope: { ruleIds: [ruleIds[0]], executionIds: [] },
      truncateSummaries: false,
    });
    expect(result.rows.map((row) => row.traceId)).toContain(resummarized);
  });

  it("counts summaries assigned to the rule's map although their rule_ids lack it", async () => {
    // A fit-sampled summary and a snapshot re-summary of an online-assigned trace.
    const [counts] = await getTopicResultCounts({
      projectId,
      window: {
        from: new Date("2026-10-09T00:00:00.000Z"),
        to: new Date("2026-10-10T00:00:00.000Z"),
      },
      facets: [{ facetId, version: 1, runId: runIds[0], ruleId: ruleIds[0] }],
    });
    expect(counts).toMatchObject({ total: 2, usable: 2 });
  });

  it("keeps each map's counts and summaries to the traces it owns", async () => {
    const [supportCounts, billingCounts, snapshotCounts] =
      await getTopicResultCounts({
        projectId,
        window: isolationWindow,
        facets: [
          { facetId, version: 1, runId: runIds[0], ruleId: ruleIds[0] },
          { facetId, version: 1, runId: runIds[1], ruleId: ruleIds[1] },
          {
            facetId,
            version: 1,
            runId: snapshotRunId,
            skipSummaryCounts: true,
          },
        ],
      });
    expect(supportCounts).toMatchObject({
      total: 2,
      usable: 2,
      awaiting: 0,
      assigned: 2,
      topics: [{ topicId: "topic-support", count: 2 }],
    });
    // Billing's unassigned trace waits only in Billing's map.
    expect(billingCounts).toMatchObject({
      total: 3,
      usable: 3,
      awaiting: 1,
      assigned: 2,
      topics: [{ topicId: "topic-billing", count: 2 }],
    });
    expect(snapshotCounts).toMatchObject({
      total: 0,
      assigned: 1,
      topics: [{ topicId: "topic-snapshot", count: 1 }],
    });

    const list = (
      publishedRunIds: string[],
      summaryScope: { ruleIds: string[]; executionIds: string[] },
    ) =>
      listCurrentTopicSummaries({
        projectId,
        window: isolationWindow,
        facetIds: [facetId],
        conditions: [],
        orderBy: "timestamp.desc",
        limit: 50,
        publishedRunIds,
        summaryScope,
        truncateSummaries: false,
      }).then((result) => result.rows.map((row) => row.traceId).sort());
    expect(
      await list([runIds[0]], { ruleIds: [ruleIds[0]], executionIds: [] }),
    ).toEqual([shared, supportOnly].sort());
    expect(
      await list([runIds[1]], { ruleIds: [ruleIds[1]], executionIds: [] }),
    ).toEqual([billingAwaiting, billingOnly, shared].sort());
    expect(
      await list([snapshotRunId], {
        ruleIds: [],
        executionIds: [snapshotExecutionId],
      }),
    ).toEqual([snapshotOnly]);
  });

  it("matches a summary's topic filter in any rule's map", async () => {
    const result = await listCurrentTopicSummaries({
      projectId,
      window,
      facetIds: [facetId],
      conditions: [
        {
          column: "topicId",
          match: { operator: "any of", values: ["topic-billing"] },
        },
      ],
      orderBy: "timestamp.desc",
      limit: 50,
      includeAssignment: true,
      truncateSummaries: false,
    });
    expect(result.rows).toEqual([
      expect.objectContaining({
        traceId: both,
        assignment: expect.objectContaining({ topicId: "topic-billing" }),
      }),
    ]);
  });

  it("filters summaries on every rule's assignment, not just the row it shows", async () => {
    const list = (conditions: TopicResultCondition[]) =>
      listCurrentTopicSummaries({
        projectId,
        window,
        facetIds: [facetId],
        conditions,
        orderBy: "timestamp.desc",
        limit: 50,
        includeAssignment: true,
        truncateSummaries: false,
      }).then((result) => result.rows.map((row) => row.traceId));
    // Excluding Billing's topic drops the trace Support also assigned.
    expect(
      await list([
        {
          column: "topicId",
          match: { operator: "none of", values: ["topic-billing"] },
        },
      ]),
    ).toEqual([firstOnly]);
    // Unassigned rows add no topic id, so an empty id excludes nothing.
    expect(
      (
        await list([
          { column: "topicId", match: { operator: "none of", values: [""] } },
        ])
      ).sort(),
    ).toEqual([both, firstOnly].sort());
    // A stale assignment in one map doesn't make an assigned trace awaiting.
    expect(
      await list([
        {
          column: "assignmentStatus",
          match: { operator: "any of", values: ["awaiting_map"] },
        },
      ]),
    ).toEqual([]);
  });
});
