import { beforeEach, describe, expect, it, vi } from "vitest";
import { Readable } from "node:stream";
import type {
  TopicAssignment,
  TopicDefinition,
  TopicSummary,
} from "../../topics";
import {
  readTopicAssignments,
  readTopicMapAssignments,
  readTopicRunTraceIds,
  writeTopicAssignments,
  readLatestTopicAssignments,
  getLatestFacetSummaries,
  getTopicSummaryCounts,
  getTopicExecutionCosts,
  getTopicClusteringSummaries,
  writeTopicSummaries,
  normalizeTopicDefinitionCosts,
  getTopicDefinitions,
  writeTopicDefinitions,
  hasStoredTopicSummaries,
  decodeTopicWindowRows,
} from "./clickhouse";
import { selectTopicTracePreview } from "../repositories/topic-trace-preview";
import { InvalidRequestError } from "../../errors/InvalidRequestError";

const mocks = vi.hoisted(() => ({
  insert: vi.fn(),
  exec: vi.fn(),
  query: vi.fn(),
  queryStream: vi.fn(),
  cacheGet: vi.fn(),
  cacheSet: vi.fn(),
}));
vi.mock("../redis/redis", () => ({
  redis: { get: mocks.cacheGet, set: mocks.cacheSet },
}));
vi.mock("../clickhouse/client", () => ({
  clickhouseClient: () => ({ insert: mocks.insert, exec: mocks.exec }),
  convertDateToClickhouseDateTime: (date: Date) => date.toISOString(),
}));
vi.mock("../clickhouse/queryTags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../clickhouse/queryTags")>()),
  buildClickHouseLogComment: () => "{}",
}));
vi.mock("../repositories/clickhouse", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../repositories/clickhouse")>()),
  queryClickhouse: mocks.query,
  queryClickhouseStream: mocks.queryStream,
}));
vi.mock("../instrumentation", () => ({ traceException: vi.fn() }));
vi.mock("../logger", () => ({ logger: { warn: vi.fn() } }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.query.mockResolvedValue([]);
  mocks.queryStream.mockImplementation(async function* () {});
  mocks.exec.mockImplementation(async () => ({ stream: Readable.from([]) }));
  mocks.cacheGet.mockResolvedValue(null);
});

describe("Topics execution estimates", () => {
  it("rejects an oversized coverage set instead of returning partial preview counts", async () => {
    mocks.query.mockImplementation(async ({ tags }) => {
      if (tags.route === "topics-summary-estimate") {
        throw Object.assign(new Error("Set size limit exceeded"), {
          type: "SET_SIZE_LIMIT_EXCEEDED",
        });
      }
      return [{ matched: 100, sampled: 50 }];
    });
    await expect(
      selectTopicTracePreview({
        projectId: "project-a",
        window: { from: new Date("2026-01-01"), to: new Date("2026-01-02") },
        filter: [],
        facets: [{ facetId: "support", version: 1 }],
        embeddingConfig: { embeddingModel: "test", embeddingDimensions: 256 },
      }),
    ).rejects.toThrow(
      new InvalidRequestError(
        "Topics preview exceeded query limits. Narrow the time window or add filters.",
      ),
    );
  });

  it("keeps history readable when ClickHouse cannot provide an estimate", async () => {
    mocks.query.mockRejectedValue(new Error("ClickHouse unavailable"));
    expect(await getTopicExecutionCosts("project-a", ["execution-a"])).toEqual(
      {},
    );
  });
});

describe("Topics summary readiness", () => {
  it("returns ClickHouse readiness even when Redis reads and writes fail", async () => {
    mocks.cacheGet.mockRejectedValue(new Error("Redis unavailable"));
    mocks.cacheSet.mockRejectedValue(new Error("Redis unavailable"));
    mocks.query.mockResolvedValue([{ found: 1 }]);

    expect(await hasStoredTopicSummaries("project-a")).toBe(true);
    expect(mocks.query).toHaveBeenCalledOnce();
  });

  it("skips ClickHouse once a project has collected summaries", async () => {
    mocks.cacheGet.mockResolvedValue("1");

    expect(await hasStoredTopicSummaries("project-a")).toBe(true);
    expect(mocks.query).not.toHaveBeenCalled();
  });

  it("caches empty projects briefly and detects summaries after the cache expires", async () => {
    expect(await hasStoredTopicSummaries("project-a")).toBe(false);
    expect(mocks.cacheSet).toHaveBeenCalledWith(
      "langfuse:topics:has-summaries:project-a",
      "0",
      "EX",
      30,
    );

    mocks.cacheGet.mockResolvedValue("0");
    expect(await hasStoredTopicSummaries("project-a")).toBe(false);
    expect(mocks.query).toHaveBeenCalledTimes(1);

    mocks.cacheGet.mockResolvedValue(null);
    mocks.query.mockResolvedValue([{ found: 1 }]);
    expect(await hasStoredTopicSummaries("project-a")).toBe(true);
    expect(mocks.query).toHaveBeenCalledTimes(2);
    expect(mocks.cacheSet).toHaveBeenCalledWith(
      "langfuse:topics:has-summaries:project-a",
      "1",
      "EX",
      1800,
    );
  });
});

const clickhouseNumberMap = (values: Record<string, number>) =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, String(value)]),
  );

const summaryFixture: TopicSummary = {
  projectId: "project-a",
  facetId: "facet-a",
  facetVersion: 1,
  traceId: "trace-a",
  sessionId: null,
  triggerType: "rule",
  ruleIds: ["rule-a"],
  executionId: null,
  environment: "production",
  traceName: "billing-assistant",
  unitStartTime: "2026-09-16T00:00:00.000Z",
  state: "complete",
  summary: "Requests an invoice",
  labels: [],
  embedding: [0.1, 0.2],
  transcriptId: "poc",
  transcriptVersion: "poc",
  transcriptBytes: 0,
  summaryModel: "gpt-4.1-nano",
  embeddingModel: "eu.cohere.embed-v4:0",
  providedUsageDetails: {
    summary_input: 10,
    summary_output: 5,
    embedding_input: 5,
  },
  usageDetails: {
    summary_input: 10,
    summary_output: 5,
    embedding_input: 5,
    total: 20,
  },
  providedCostDetails: { summary_input: 0.0008 },
  costDetails: {
    summary_input: 0.0008,
    summary_output: 0.0002,
    embedding_input: 0.0001,
    total: 0.0011,
  },
  createdAt: "2026-09-16T00:01:00.000Z",
  metadata: {},
};

const assignmentFixture: TopicAssignment = {
  projectId: "project-a",
  facetId: "facet-a",
  facetVersion: 1,
  traceId: "trace-a",
  sessionId: null,
  environment: summaryFixture.environment,
  traceName: summaryFixture.traceName,
  unitStartTime: summaryFixture.unitStartTime,
  summaryProcessedAt: summaryFixture.createdAt,
  coordinates: null,
  runId: "published-run",
  ruleId: "rule-a",
  topicId: null,
  topicVersionId: null,
  distance: null,
  runnerUpDistance: null,
  origin: "online",
  createdAt: "2026-09-17T01:00:00.000Z",
};

const timeRange = {
  from: new Date("2026-09-01T00:00:00.000Z"),
  to: new Date("2026-10-01T00:00:00.000Z"),
};

describe("Topics clustering capacity", () => {
  const { unitStartTime, createdAt, metadata, ...summary } = summaryFixture;
  const row = {
    ...summary,
    unitStartTimeMs: String(Date.parse(unitStartTime)),
    createdAtMs: String(Date.parse(createdAt)),
    metadataJson: JSON.stringify(metadata),
  };
  const embedding = {
    embeddingModel: summaryFixture.embeddingModel,
    embeddingDimensions: summaryFixture.embedding.length,
  };

  const args = ["project-a", "facet-a", 1, embedding, timeRange] as const;
  const limits = { maxRows: 2, maxBytes: 10_000 };

  beforeEach(() => {
    mocks.query.mockResolvedValue([
      { facetId: "facet-a", facetVersion: 1, count: "2" },
    ]);
  });

  it.each([
    { reason: "rows", maxRows: 1, maxBytes: 10_000 },
    { reason: "embedding bytes", maxRows: 2, maxBytes: 1 },
  ])(
    "rejects excessive $reason before inspecting payloads",
    async (capacity) => {
      await expect(
        getTopicClusteringSummaries(...args, capacity),
      ).rejects.toThrow("smaller time window");
      expect(mocks.query).toHaveBeenCalledOnce();
      expect(mocks.queryStream).not.toHaveBeenCalled();
    },
  );

  it("selects a cohort inside ClickHouse and samples its summarized traces with the cohort seed", async () => {
    const traces = {
      query: "SELECT id FROM matching WHERE env = {envFilter:String}",
      params: { envFilter: "production" },
    };
    const sample = { seed: "analysis-seed", limit: 20_000 };
    await getTopicSummaryCounts(
      "project-a",
      [{ facetId: "facet-a", version: 1 }],
      embedding,
      timeRange,
      { traces, sample },
    );
    const counts = mocks.query.mock.calls[0][0];
    expect(counts.query).toContain(`AND trace_id IN (${traces.query})`);
    expect(counts.query).toMatch(
      /ORDER BY cityHash64\(trace_id, \{cohortSeed:String\}\), trace_id\s+LIMIT \{cohortLimit:UInt64\} BY facet_id, facet_version/,
    );
    expect(counts.query).not.toContain("cohortTraceIds");
    expect(counts.params).not.toHaveProperty("cohortTraceIds");
    expect(counts.params).toMatchObject({
      envFilter: "production",
      cohortSeed: "analysis-seed",
      cohortLimit: 20_000,
    });

    mocks.queryStream.mockImplementation(async function* () {
      yield row;
    });
    await getTopicClusteringSummaries(...args, limits, { traces, sample });
    const [{ query, params }] = mocks.queryStream.mock.calls[0];
    expect(query).toContain(`AND trace_id IN (${traces.query})`);
    expect(query).toContain("LIMIT {cohortLimit:UInt64}");
    expect(params).toMatchObject({
      envFilter: "production",
      cohortSeed: "analysis-seed",
    });
    expect(params).not.toHaveProperty("cohortTraceIds");
  });

  it("returns the complete at-limit cohort and bounds the query result", async () => {
    mocks.queryStream.mockImplementation(async function* () {
      yield row;
      yield { ...row, traceId: "trace-b" };
    });
    // A fit holds each vector as float32.
    const embedding = Float32Array.from(summaryFixture.embedding);
    expect(await getTopicClusteringSummaries(...args, limits)).toEqual([
      { ...summaryFixture, embedding },
      { ...summaryFixture, traceId: "trace-b", embedding },
    ]);
    const { query, params, clickhouseSettings } =
      mocks.queryStream.mock.calls[0][0];
    expect(query.trim()).toMatch(/LIMIT \{maximumRows:UInt64\}$/);
    expect(params.maximumRows).toBe(3);
    expect(clickhouseSettings).toMatchObject({
      max_result_bytes: "10000",
      result_overflow_mode: "throw",
    });
  });

  it("rejects growth after preflight and closes the stream immediately", async () => {
    let yielded = 0;
    let closed = false;
    mocks.queryStream.mockImplementation(async function* () {
      try {
        for (let index = 0; index < 5; index++) {
          yielded++;
          yield { ...row, traceId: `trace-${index}` };
        }
      } finally {
        closed = true;
      }
    });
    await expect(getTopicClusteringSummaries(...args, limits)).rejects.toThrow(
      "no partial cohort",
    );
    expect(yielded).toBe(3);
    expect(closed).toBe(true);
  });

  it("rejects text exceeding the decoded budget despite a small embedding", async () => {
    mocks.queryStream.mockImplementation(async function* () {
      yield { ...row, summary: "x".repeat(10_000) };
    });
    await expect(getTopicClusteringSummaries(...args, limits)).rejects.toThrow(
      "smaller time window",
    );
  });

  it.each([
    ["ClickHouse read failed", "ClickHouse read failed"],
    [
      "Limit for result exceeded: TOO_MANY_ROWS_OR_BYTES",
      "smaller time window",
    ],
  ])("rejects a partial stream on %s", async (message, expected) => {
    mocks.queryStream.mockImplementation(async function* () {
      yield row;
      throw new Error(message);
    });
    await expect(getTopicClusteringSummaries(...args, limits)).rejects.toThrow(
      expected,
    );
  });

  it("rejects a previous map that exceeds the continuity population limit", async () => {
    mocks.query.mockResolvedValue([
      { traceId: "trace-a" },
      { traceId: "trace-b" },
      { traceId: "trace-c" },
    ]);
    await expect(
      readTopicRunTraceIds(
        "project-a",
        { facetId: "facet-a", version: 1 },
        "previous-run",
        timeRange,
        2,
      ),
    ).rejects.toThrow("continuity cohort");
  });
});

it("bounds Topics payload reads by their storage timestamp", async () => {
  const facet = { facetId: "facet-a", version: 1 };
  const embedding = {
    embeddingModel: "eu.cohere.embed-v4:0" as const,
    embeddingDimensions: 256,
  };
  const reads = [
    () => getLatestFacetSummaries("project-a", "facet-a", undefined, timeRange),
    () =>
      getTopicClusteringSummaries(
        "project-a",
        "facet-a",
        1,
        embedding,
        timeRange,
        { maxRows: 2, maxBytes: 10_000 },
      ),
    () => getTopicSummaryCounts("project-a", [facet], embedding, timeRange),
    () => readTopicRunTraceIds("project-a", facet, "run-a", timeRange, 2),
    () => readTopicMapAssignments("project-a", facet, "run-a", timeRange),
    () =>
      readTopicAssignments(
        "project-a",
        facet,
        [summaryFixture],
        "run-a",
        timeRange,
      ),
    () =>
      readLatestTopicAssignments(
        "project-a",
        "facet-a",
        ["published-run"],
        timeRange,
      ),
  ];
  for (const read of reads) {
    mocks.query.mockClear();
    mocks.queryStream.mockClear();
    await read();
    const [{ query, params }] =
      mocks.queryStream.mock.calls[0] ?? mocks.query.mock.calls[0];
    expect(query).toContain("unit_start_time >= {from:DateTime64(3, 'UTC')}");
    expect(query).toContain("unit_start_time < {to:DateTime64(3, 'UTC')}");
    expect(params).toMatchObject({
      from: timeRange.from.toISOString(),
      to: timeRange.to.toISOString(),
    });
  }
});

describe("Topics definition storage", () => {
  const topic: TopicDefinition = {
    topicVersionId: "definition-a",
    topicId: "stable-a",
    projectId: "project-a",
    createdByRunId: "run-a",
    createdAt: "2026-09-16T00:00:00.000Z",
    labels: ["billing"],
    name: "Billing",
    description: "Invoice requests",
    centroid: [0.123456789012345, 1],
    radius: 0.123456789012345,
    representativeSummaries: [],
    metadata: {},
  };

  it.each([
    { count: 10_001, dimensions: 1 },
    { count: 1024, dimensions: 1024 },
  ])(
    "bounds binary definition batches by rows and bytes: %j",
    async ({ count, dimensions }) => {
      const batches: Buffer[][] = [];
      mocks.exec.mockImplementation(async ({ values }) => {
        const batch: Buffer[] = [];
        for await (const value of values) batch.push(value);
        batches.push(batch);
        return { stream: Readable.from([]) };
      });
      await writeTopicDefinitions(
        Array.from({ length: count }, (_, i) => ({
          ...topic,
          topicVersionId: `definition-${i}`,
          centroid: Array.from({ length: dimensions }, () => 0.123456789012345),
        })),
      );
      expect(batches).toHaveLength(2);
      expect(batches.flat()).toHaveLength(count);
      for (const batch of batches) {
        expect(batch.length).toBeLessThanOrEqual(10_000);
        expect(
          batch.reduce((bytes, row) => bytes + row.length, 0),
        ).toBeLessThanOrEqual(8 * 1024 * 1024);
      }
      for (const [request] of mocks.exec.mock.calls) {
        expect(request.query).toContain("FORMAT RowBinary");
        expect(request.clickhouse_settings).toMatchObject({
          async_insert: 1,
          wait_for_async_insert: 1,
        });
      }
    },
  );

  it("propagates a failure while consuming the insert response", async () => {
    mocks.exec.mockResolvedValue({
      stream: Readable.from(
        (async function* () {
          yield Buffer.from("");
          throw new Error("Insert response failed");
        })(),
      ),
    });
    await expect(writeTopicDefinitions([topic])).rejects.toThrow(
      "Insert response failed",
    );
  });

  it("bounds exact definition lookups and scopes every batch to its project", async () => {
    const ids = Array.from({ length: 1001 }, (_, index) => `topic-${index}`);
    await getTopicDefinitions("project-a", [...ids, ids[0]], timeRange);
    const batches = mocks.query.mock.calls.map(([query]) =>
      Object.values(query.params).find(Array.isArray),
    );
    expect(batches.map((batch) => batch?.length)).toEqual([1000, 1]);
    expect(batches.flat()).toEqual(ids);
    expect(
      mocks.query.mock.calls.every(
        ([query]) =>
          query.params.p1 === "project-a" &&
          query.query.includes("t.project_id = {p1:String}"),
      ),
    ).toBe(true);
  });

  it("retains known naming prices at the stored precision, including zero", () => {
    expect(
      normalizeTopicDefinitionCosts({
        naming_input: 0,
        naming_output: 0.0000000000015,
        total: 1_000_000,
      }),
    ).toEqual({ naming_input: 0, naming_output: 0.000000000002 });
  });

  it("rejects invalid classifier values before sending any definitions", async () => {
    await expect(
      writeTopicDefinitions([topic, { ...topic, radius: NaN }]),
    ).rejects.toThrow("Invalid topic definition");
    expect(mocks.exec).not.toHaveBeenCalled();
  });
});

describe("Topics summary storage", () => {
  it("keeps trace and session lookups distinct and ignores a trace's parent session", async () => {
    await readTopicAssignments(
      "project-a",
      { facetId: "facet-a", version: 2 },
      [
        { traceId: "source-a", sessionId: "parent-a" },
        { traceId: "source-a", sessionId: "parent-b" },
        { traceId: null, sessionId: "source-a" },
      ],
      "run-a",
      timeRange,
    );
    expect(mocks.query).toHaveBeenCalledOnce();
    const { query, params } = mocks.query.mock.calls[0][0];
    expect(params).toEqual({
      from: timeRange.from.toISOString(),
      to: timeRange.to.toISOString(),
      projectId: "project-a",
      facetId: "facet-a",
      facetVersion: 2,
      traceIds: ["source-a", ""],
      sessionIds: ["", "source-a"],
      runId: "run-a",
    });
    expect(query).toContain("project_id = {projectId:String}");
    expect(query).toContain("facet_id = {facetId:String}");
    expect(query).toContain("facet_version = {facetVersion:UInt32}");
    expect(query).toContain(
      "(trace_id, if(trace_id = '', session_id, '')) IN arrayZip",
    );
  });

  it.each([
    { traceId: null, sessionId: null },
    { traceId: "", sessionId: "" },
    { environment: undefined },
  ])("rejects invalid source metadata before inserting: %j", async (source) => {
    await expect(
      writeTopicSummaries([
        { ...summaryFixture, ...source } as unknown as TopicSummary,
      ]),
    ).rejects.toThrow("Invalid Topics summary");
    await expect(
      writeTopicAssignments([
        { ...assignmentFixture, ...source } as unknown as TopicAssignment,
      ]),
    ).rejects.toThrow("Invalid Topics assignment");
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("rejects a complete summary without an embedding before sending any rows to ClickHouse", async () => {
    await expect(
      writeTopicSummaries([
        summaryFixture,
        {
          ...summaryFixture,
          state: "complete",
          embedding: [],
        },
      ]),
    ).rejects.toThrow("Invalid Topics summary");
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("bounds embedding-heavy inserts by serialized bytes and waits for durable async writes", async () => {
    const rows = Array.from({ length: 512 }, (_, index) => {
      const row = {
        ...summaryFixture,
        traceId: `trace-${index}`,
        embedding: Array.from({ length: 1536 }, () => 0.123456789),
      };
      return row;
    });
    await writeTopicSummaries(rows);
    expect(mocks.insert.mock.calls.length).toBeGreaterThan(1);
    expect(
      mocks.insert.mock.calls.flatMap(([request]) =>
        request.values.map((row: { trace_id: string }) => row.trace_id),
      ),
    ).toEqual(rows.map((row) => row.traceId));
    for (const [request] of mocks.insert.mock.calls) {
      const bytes = request.values.reduce(
        (sum: number, row: unknown) =>
          sum + Buffer.byteLength(JSON.stringify(row)) + 1,
        0,
      );
      expect(bytes).toBeLessThanOrEqual(8 * 1024 * 1024);
      expect(request.clickhouse_settings).toMatchObject({
        async_insert: 1,
        wait_for_async_insert: 1,
      });
    }
  });

  it("counts only selected facet/version pairs after deduplicating summaries", async () => {
    mocks.query.mockResolvedValue([
      { facetId: "intent", facetVersion: 1, count: "3" },
      { facetId: "outcome", facetVersion: 2, count: "5" },
    ]);
    const facets = [
      { facetId: "intent", version: 1 },
      { facetId: "outcome", version: 2 },
    ];
    const counts = await getTopicSummaryCounts(
      "project-a",
      facets,
      {
        embeddingModel: "eu.cohere.embed-v4:0",
        embeddingDimensions: 256,
      },
      timeRange,
    );
    expect(counts).toEqual([
      { facetId: "intent", facetVersion: 1, count: 3 },
      { facetId: "outcome", facetVersion: 2, count: 5 },
    ]);
    const { query, params } = mocks.query.mock.calls[0][0];
    expect(params).toMatchObject({
      projectId: "project-a",
      facetIds: ["intent", "outcome"],
      facetVersions: [1, 2],
    });
    expect(query).toContain(
      "(facet_id, facet_version) IN arrayZip({facetIds:Array(String)}, {facetVersions:Array(UInt32)})",
    );
    expect(query.indexOf("LIMIT 1 BY")).toBeLessThan(
      query.indexOf("WHERE processing_state"),
    );
  });

  it("batches source lookups within the selected project and facet version", async () => {
    const traceIds = Array.from(
      { length: 1001 },
      (_, index) => `trace-${index}`,
    );
    const sources = traceIds.map((traceId) => ({ traceId, sessionId: null }));
    const facet = { facetId: "facet-a", version: 2 };
    {
      await readTopicAssignments(
        "project-a",
        facet,
        [...sources, sources[0]],
        "run-a",
        timeRange,
      );
      expect(
        mocks.query.mock.calls.flatMap(([request]) => request.params.traceIds),
      ).toEqual(traceIds);
      expect(
        mocks.query.mock.calls.map(
          ([request]) => request.params.traceIds.length,
        ),
      ).toEqual([1000, 1]);
      for (const [{ query, params }] of mocks.query.mock.calls) {
        expect(params).toMatchObject({
          projectId: "project-a",
          facetId: "facet-a",
          facetVersion: 2,
        });
        expect(query).toContain("project_id = {projectId:String}");
        expect(query).toContain("facet_id = {facetId:String}");
        expect(query).toContain("facet_version = {facetVersion:UInt32}");
        expect(query).toContain(
          "LIMIT 1 BY project_id, facet_id, facet_version, trace_id, if(trace_id = '', session_id, '')",
        );
        expect(query).not.toContain("SHA256");
      }
      mocks.query.mockClear();
    }
  });

  it.each([
    { traceId: "trace-a", sessionId: null },
    { traceId: "trace-a", sessionId: "session-a" },
    { traceId: null, sessionId: "session-a" },
    { traceId: "trace-a", sessionId: null, environment: "" },
  ] as const)(
    "roundtrips summary identity and provenance: %j",
    async (identity) => {
      const summary: TopicSummary = {
        ...summaryFixture,
        ...identity,
      };
      await writeTopicSummaries([summary]);
      const inserted = mocks.insert.mock.calls[0][0].values[0];
      expect(inserted).toMatchObject({
        project_id: "project-a",
        trace_id: identity.traceId ?? "",
        session_id: identity.sessionId ?? "",
        trigger_type: "rule",
        rule_ids: ["rule-a"],
        execution_id: "",
        environment: summary.environment,
        trace_name: identity.traceId ? summary.traceName : "",
        provided_usage_details: summary.providedUsageDetails,
        usage_details: summary.usageDetails,
        provided_cost_details: summary.providedCostDetails,
        cost_details: summary.costDetails,
      });
      mocks.query.mockResolvedValue([
        {
          facetId: summary.facetId,
          facetVersion: summary.facetVersion,
          count: "1",
        },
      ]);
      const row = {
        ...summary,
        traceId: identity.traceId ?? "",
        sessionId: identity.sessionId ?? "",
        traceName: inserted.trace_name,
        unitStartTimeMs: Date.parse(summary.unitStartTime).toString(),
        createdAtMs: Date.parse(inserted.created_at).toString(),
        providedUsageDetails: clickhouseNumberMap(summary.providedUsageDetails),
        usageDetails: clickhouseNumberMap(summary.usageDetails),
        providedCostDetails: clickhouseNumberMap(summary.providedCostDetails),
        costDetails: clickhouseNumberMap(summary.costDetails),
        metadataJson: "{}",
      };
      mocks.queryStream.mockImplementation(async function* () {
        yield row;
      });
      expect(
        await getTopicClusteringSummaries(
          "project-a",
          summary.facetId,
          summary.facetVersion,
          {
            embeddingModel: summary.embeddingModel,
            embeddingDimensions: summary.embedding.length,
          },
          timeRange,
          { maxRows: 2, maxBytes: 100_000 },
        ),
      ).toEqual([
        {
          ...summary,
          traceName: inserted.trace_name,
          embedding: Float32Array.from(summary.embedding),
        },
      ]);
    },
  );
});

describe("Topics classifications", () => {
  it("derives original map membership from project-scoped assignments", async () => {
    mocks.query.mockResolvedValueOnce([{ traceId: "discovery-trace" }]);
    expect(
      await readTopicRunTraceIds(
        "project-a",
        { facetId: "facet-a", version: 1 },
        "run-a",
        timeRange,
        1,
      ),
    ).toEqual(["discovery-trace"]);
    const discoveryQuery = mocks.query.mock.calls[0][0];
    expect(discoveryQuery.params).toEqual({
      from: timeRange.from.toISOString(),
      to: timeRange.to.toISOString(),
      projectId: "project-a",
      runId: "run-a",
      facetId: "facet-a",
      facetVersion: 1,
      maximumRows: 2,
    });
    for (const filter of [
      "project_id = {projectId:String}",
      "clustering_run_id = {runId:String}",
      "origin = 'initial'",
    ])
      expect(discoveryQuery.query).toContain(filter);
  });

  it("batches valid assignments without dropping results and rejects invalid references", async () => {
    const rows = Array.from({ length: 10_001 }, (_, index) => {
      const row = {
        ...assignmentFixture,
        traceId: `trace-${index}`,
        topicId: "topic-a",
        topicVersionId: "topic-v1",
      };
      return row;
    });
    await writeTopicAssignments(rows);
    expect(
      mocks.insert.mock.calls.map(([request]) => request.values.length),
    ).toEqual([10_000, 1]);
    expect(
      mocks.insert.mock.calls.flatMap(([request]) =>
        request.values.map((row: { trace_id: string }) => row.trace_id),
      ),
    ).toEqual(rows.map((row) => row.traceId));
    expect(mocks.insert.mock.calls[0][0].values[0]).toMatchObject({
      clustering_run_id: "published-run",
      topic_stable_id: "topic-a",
      topic_id: "topic-v1",
    });
    for (const invalid of [
      { topicId: "topic-a" },
      { runId: null, coordinates: [0, 0] },
    ] satisfies Partial<TopicAssignment>[])
      await expect(
        writeTopicAssignments([{ ...assignmentFixture, ...invalid }]),
      ).rejects.toThrow("Invalid Topics assignment");
  });

  it.each([
    { traceId: "trace-a", sessionId: "session-a" },
    { traceId: null, sessionId: "session-a" },
    { traceId: "trace-a", sessionId: "session-a", environment: "" },
  ] as const)(
    "serializes and reads a published map outlier's source metadata and summary timestamp: %j",
    async (source) => {
      const row: TopicAssignment = { ...assignmentFixture, ...source };
      await writeTopicAssignments([row]);
      const inserted = mocks.insert.mock.calls[0][0].values[0];
      expect(inserted).toMatchObject({
        trace_id: row.traceId ?? "",
        session_id: row.sessionId ?? "",
        environment: row.environment,
        trace_name: row.traceId ? row.traceName : "",
        clustering_run_id: "published-run",
        topic_stable_id: "",
        topic_id: "",
        summary_processed_at: row.summaryProcessedAt,
        created_at: row.createdAt,
        coordinates: [],
      });
      mocks.query.mockResolvedValue([
        {
          ...row,
          traceId: row.traceId ?? "",
          sessionId: row.sessionId ?? "",
          traceName: inserted.trace_name,
          topicId: "",
          topicVersionId: "",
          coordinates: [],
          unitStartTimeMs: Date.parse(row.unitStartTime).toString(),
          summaryProcessedAtMs: Date.parse(row.summaryProcessedAt).toString(),
          createdAtMs: Date.parse(row.createdAt).toString(),
        },
      ]);
      expect(
        await readLatestTopicAssignments(
          "project-a",
          "facet-a",
          ["published-run"],
          timeRange,
        ),
      ).toEqual([{ ...row, traceName: inserted.trace_name }]);
      const { query, params } = mocks.query.mock.calls[0][0];
      expect(params).toEqual({
        from: timeRange.from.toISOString(),
        to: timeRange.to.toISOString(),
        projectId: "project-a",
        facetId: "facet-a",
        publishedRunIds: ["published-run"],
      });
      expect(query).toContain("facet_id = {facetId:String}");
      expect(query).toContain(
        "AND clustering_run_id IN {publishedRunIds:Array(String)}",
      );
      expect(query).toContain(
        "ORDER BY facet_version DESC, created_at DESC, origin DESC",
      );
      expect(query).toContain(
        "LIMIT 1 BY project_id, facet_id, clustering_run_id, trace_id, if(trace_id = '', session_id, '')",
      );
    },
  );

  it("reads latest initial membership including rows with missing coordinates", async () => {
    await readTopicMapAssignments(
      "project-a",
      { facetId: "facet-a", version: 1 },
      "run-a",
      timeRange,
    );
    const { query, params } = mocks.query.mock.calls[0][0];
    expect(params).toEqual({
      from: timeRange.from.toISOString(),
      to: timeRange.to.toISOString(),
      projectId: "project-a",
      runId: "run-a",
      facetId: "facet-a",
      facetVersion: 1,
    });
    for (const filter of [
      "project_id = {projectId:String}",
      "clustering_run_id = {runId:String}",
      "origin = 'initial'",
      "trace_id != ''",
    ]) {
      expect(query.indexOf(filter)).toBeGreaterThan(0);
      expect(query.indexOf(filter)).toBeLessThan(query.indexOf("LIMIT 1 BY"));
    }
    expect(query).not.toContain("length(coordinates)");
  });

  it("decodes window rows that arrive split at any byte", () => {
    // LEB128 length, so a 200-character trace ID takes two bytes.
    const text = (value: string) =>
      Buffer.concat([
        Buffer.from(
          value.length < 128
            ? [value.length]
            : [(value.length % 128) + 128, Math.floor(value.length / 128)],
        ),
        Buffer.from(value),
      ]);
    const row = (
      traceId: string,
      sessionId: string,
      labels: string[],
      embedding: number[],
    ) => {
      const times = Buffer.alloc(16);
      times.writeBigInt64LE(1_788_000_000_000n, 0);
      times.writeBigInt64LE(1_788_000_060_000n, 8);
      return Buffer.concat([
        text(traceId),
        text(sessionId),
        text("default"),
        text("trace"),
        times,
        Buffer.from([labels.length]),
        ...labels.map(text),
        // 300 values need a two-byte length.
        Buffer.from([
          (embedding.length % 128) + 128,
          Math.floor(embedding.length / 128),
        ]),
        Buffer.from(Float32Array.from(embedding).buffer),
      ]);
    };
    const vector = Array.from({ length: 300 }, (_, index) => index / 8);
    const longTraceId = "a".repeat(200);
    const bytes = Buffer.concat([
      row("a", "", [], vector),
      row(longTraceId, "session", ["billing", "refund"], vector.toReversed()),
    ]);
    const whole = decodeTopicWindowRows(bytes);
    expect(whole.consumed).toBe(bytes.length);
    expect(whole.rows).toEqual([
      {
        traceId: "a",
        sessionId: null,
        environment: "default",
        traceName: "trace",
        unitStartTime: "2026-08-29T10:40:00.000Z",
        createdAt: "2026-08-29T10:41:00.000Z",
        labels: [],
        embedding: Float32Array.from(vector),
      },
      expect.objectContaining({
        traceId: longTraceId,
        sessionId: "session",
        labels: ["billing", "refund"],
        embedding: Float32Array.from(vector.toReversed()),
      }),
    ]);
    for (let split = 0; split < bytes.length; split++) {
      const first = decodeTopicWindowRows(bytes.subarray(0, split));
      const rest = decodeTopicWindowRows(bytes.subarray(first.consumed));
      expect([...first.rows, ...rest.rows]).toEqual(whole.rows);
    }
  });
});
