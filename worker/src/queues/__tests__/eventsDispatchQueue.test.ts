import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { type Job } from "bullmq";
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { SpanStatusCode, trace } from "@opentelemetry/api";
import { tracing } from "@opentelemetry/sdk-node";
import {
  assembleSessionTranscript,
  getEventsDispatchEventStream,
  getEventsDispatchSessionEventStream,
  QueueJobs,
  recordDistribution,
  recordIncrement,
  redis,
  TRANSCRIPT_MAX_CHARACTERS,
  type EventsDispatchEventRow,
  type QueueName,
  type TQueueJobTypes,
  type TranscriptStorage,
} from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import type { env as SharedEnv } from "@langfuse/shared/src/env";
import { env } from "../../env";
import { ACKNOWLEDGE_RECORDING_SCRIPT } from "../../features/eventsDispatch/readiness";
import {
  getRecordingKeys,
  getTraceDispatchShard,
  recordTraceActivity,
} from "../../features/eventsDispatch/trace/recording";
import {
  getSessionRecordingKeys,
  recordSessionActivity,
  sessionMaps,
} from "../../features/eventsDispatch/session/recording";
import { sessionDispatchConfig } from "../../features/eventsDispatch/session/config";
import { SESSION_EXPERIMENT_MARKER } from "../../features/eventsDispatch/session/experiment";
import { eventsDispatchQueueProcessor } from "../eventsDispatchQueue";

// Keys share the local Redis, so each run uses its own project. Shared code
// reads its own env copy at load, so the allowlist is set before any import.
const projectId = vi.hoisted(() => {
  const id = `project-${crypto.randomUUID()}`;
  vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "STAGING");
  vi.stubEnv("LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS", id);
  return id;
});
const inputStorage = vi.hoisted(() => ({
  put: vi.fn<TranscriptStorage["put"]>(),
  get: vi.fn<TranscriptStorage["get"]>(),
}));
const topicsTraceAdd = vi.hoisted(() => vi.fn());
const judgeAdd = vi.hoisted(() => vi.fn());

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const original =
    await importOriginal<typeof import("@langfuse/shared/src/server")>();
  return {
    ...original,
    redis: original.createNewRedisInstance({
      keyPrefix: `events-dispatch-test-${randomUUID()}:`,
    }),
    getEventsDispatchEventStream: vi.fn(),
    getEventsDispatchSessionEventStream: vi.fn(),
    assembleSessionTranscript: vi.fn(original.assembleSessionTranscript),
    recordIncrement: vi.fn(),
    recordDistribution: vi.fn(),
    createTranscriptStorage: () => inputStorage,
    TopicsTraceQueue: { getInstance: () => ({ add: topicsTraceAdd }) },
    LLMAsJudgeExecutionQueue: { getInstance: () => ({ add: judgeAdd }) },
  };
});

// "rule" runs a Topics facet, "judge" a trace judge; recorded IDs without a stored rule are dropped.
vi.mock("@langfuse/shared/src/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/db")>()),
  prisma: {
    evaluationRule: {
      findMany: vi.fn(async () => [
        { id: "rule", assignments: [{ evaluator: { type: "FACET" } }] },
        {
          id: "judge",
          assignments: [{ evaluator: { type: "LLM_AS_JUDGE" } }],
        },
      ]),
    },
    evaluationRuleEvaluatorAssignment: {
      findMany: vi.fn(async () => [
        {
          id: "assignment",
          evaluatorId: "evaluator",
          evaluator: { type: "LLM_AS_JUDGE" },
          evaluationRule: { id: "judge", delay: null },
        },
      ]),
    },
    jobExecution: {
      upsert: vi.fn(async () => ({})),
      createMany: vi.fn(async () => ({ count: 0 })),
      deleteMany: vi.fn(async () => ({ count: 0 })),
    },
  },
}));

const finishedSpans = new tracing.InMemorySpanExporter();
trace.setGlobalTracerProvider(
  new tracing.BasicTracerProvider({
    spanProcessors: [new tracing.SimpleSpanProcessor(finishedSpans)],
  }),
);

// The copy that shared code reads; an ESM import resolves to another one.
const sharedEnv = createRequire(import.meta.url)("@langfuse/shared/src/env")
  .env as typeof SharedEnv;

const originals = {
  region: env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION,
  eventsDispatch: env.LANGFUSE_EVENTS_DISPATCH_ENABLED,
  experimentRate:
    env.LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL,
  allowlist: sharedEnv.LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS,
};
const MINUTE_MS = 60_000;
const member = (traceId: string) => JSON.stringify([projectId, traceId]);
const keysOf = (traceId: string) =>
  getRecordingKeys(getTraceDispatchShard(member(traceId)));
const readPending = async (traceId: string) => {
  const value = await redis!.hget(keysOf(traceId).pending, member(traceId));
  return value === null ? null : JSON.parse(value);
};
const sessionKeysOf = (sessionId: string) =>
  getSessionRecordingKeys(sessionMaps.shard(member(sessionId)));
const readSessionPending = async (sessionId: string) => {
  const value = await redis!.hget(
    sessionKeysOf(sessionId).pending,
    member(sessionId),
  );
  return value === null ? null : JSON.parse(value);
};

/** Values recorded for one `langfuse.session_dispatch` distribution. */
const sessionDispatchValues = (metric: string, tags?: Record<string, string>) =>
  vi
    .mocked(recordDistribution)
    .mock.calls.filter(
      ([name, , callTags]) =>
        name === `langfuse.session_dispatch.${metric}` &&
        JSON.stringify(callTags) === JSON.stringify(tags),
    )
    .map(([, value]) => value);

/** Record ingestion activity; acknowledge removes pending state as the dispatcher does after enqueueing. */
async function recordAndAcknowledge(traceIds: string[], acknowledge = true) {
  await recordTraceActivity(
    projectId,
    traceIds.map((traceId) => ({
      traceId,
      spanStartTimeISO: new Date(1_000_000).toISOString(),
      ruleIds: ["rule"],
      serializedEventBytes: 100,
    })),
  );
  const revisions = new Map<string, string>();
  for (const traceId of traceIds) {
    revisions.set(traceId, (await readPending(traceId)).revision);
    if (!acknowledge) continue;
    await redis!.hdel(keysOf(traceId).pending, member(traceId));
    await redis!.zrem(keysOf(traceId).due, member(traceId));
  }
  return revisions;
}

function streamRows(traceIds: string[], withoutMessages: string[] = []) {
  vi.mocked(getEventsDispatchEventStream).mockImplementation(
    async function* () {
      for (const traceId of traceIds)
        yield {
          project_id: projectId,
          trace_id: traceId,
          session_id: "",
          environment: "default",
          span_id: `span-${traceId}`,
          parent_span_id: null,
          start_time: "2026-11-05 00:00:00.000000",
          event_ts: "2026-11-05 00:00:00.000000",
          type: "GENERATION",
          name: "generation",
          input: withoutMessages.includes(traceId)
            ? ""
            : JSON.stringify([{ role: "user", content: "hello" }]),
          output: "",
          metadata: {},
          level: "DEFAULT",
          status_message: null,
          tool_definitions: {},
          tool_calls: [],
          tool_call_names: [],
        };
    },
  );
}

const job = (
  traces: {
    traceId: string;
    revision: string;
    failedCount?: number;
    ruleIds?: string[];
  }[],
) =>
  ({
    name: QueueJobs.EventsDispatchJob,
    data: {
      id: randomUUID(),
      name: QueueJobs.EventsDispatchJob,
      timestamp: new Date(),
      payload: {
        traces: traces.map((trace) => ({
          projectId,
          minStart: 1_000_000,
          maxStart: 1_000_000,
          ruleIds: ["rule"],
          ...trace,
        })),
      },
    },
    opts: {},
  }) as unknown as Job<TQueueJobTypes[QueueName.EventsDispatch]>;

const sessionJob = (
  sessionIds: string[],
  ruleIds: Record<string, string[]> = {},
) =>
  ({
    name: QueueJobs.EventsDispatchSessionJob,
    data: {
      id: randomUUID(),
      name: QueueJobs.EventsDispatchSessionJob,
      timestamp: new Date(),
      payload: {
        sessions: sessionIds.map((sessionId) => ({
          projectId,
          sessionId,
          minStart: 1_000_000,
          maxStart: 1_000_000,
          revision: "r1",
          ruleIds: ruleIds[sessionId] ?? ["session-rule"],
          failedCount: 0,
          serializedEventBytes: 100,
        })),
      },
    },
    opts: {},
  }) as unknown as Job<TQueueJobTypes[QueueName.EventsDispatch]>;

type SessionRows = [
  withRows: string[],
  rowCounts?: Record<string, number>,
  rowOverrides?: Record<
    string,
    (index: number) => Partial<EventsDispatchEventRow>
  >,
];

/** One active rule for the job's sessions, and their rows. */
function mockSessionReads(...rows: SessionRows) {
  vi.mocked(
    prisma.evaluationRuleEvaluatorAssignment.findMany,
  ).mockResolvedValueOnce([
    {
      id: "session-assignment",
      evaluatorId: "evaluator",
      evaluator: { type: "LLM_AS_JUDGE" },
      evaluationRule: { id: "session-rule", delay: null },
    },
  ] as never);
  mockSessionRows(...rows);
}

/** The read yields one message row for each listed session, or `rowCounts` rows; other sessions have no rows. */
function mockSessionRows(
  ...[withRows, rowCounts = {}, rowOverrides = {}]: SessionRows
) {
  vi.mocked(getEventsDispatchSessionEventStream).mockImplementation(
    async function* (sessions) {
      for (const { projectId, sessionId } of sessions) {
        if (!withRows.includes(sessionId)) continue;
        for (let index = 0; index < (rowCounts[sessionId] ?? 1); index++)
          yield {
            project_id: projectId,
            trace_id: `trace-${sessionId}`,
            session_id: sessionId,
            environment: "default",
            trace_name: "",
            span_id: `span-${sessionId}-${index}`,
            parent_span_id: null,
            start_time: "2026-11-05 00:00:00.000000",
            event_ts: "2026-11-05 00:00:00.000000",
            type: "GENERATION",
            name: "generation",
            input: JSON.stringify([{ role: "user", content: sessionId }]),
            output: "",
            metadata: {},
            level: "DEFAULT",
            status_message: null,
            tool_definitions: {},
            tool_calls: [],
            tool_call_names: [],
            ...rowOverrides[sessionId]?.(index),
          };
      }
    },
  );
}

const sessionIdsOf = (
  calls: [ReadonlyArray<{ sessionId: string }>, ...unknown[]][],
) => calls.map(([sessions]) => sessions.map(({ sessionId }) => sessionId));

describe("events dispatch consumer", () => {
  beforeEach(async () => {
    env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "STAGING";
    env.LANGFUSE_EVENTS_DISPATCH_ENABLED = "true";
    vi.clearAllMocks();
    finishedSpans.reset();
    judgeAdd.mockResolvedValue(undefined);
    inputStorage.put.mockResolvedValue({
      outcome: "stored",
      jsonLength: 10,
      key: "stored.json",
    });
  });

  afterEach(() => {
    env.LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL =
      originals.experimentRate;
    sharedEnv.LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS = originals.allowlist;
  });

  afterAll(async () => {
    env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originals.region;
    env.LANGFUSE_EVENTS_DISPATCH_ENABLED = originals.eventsDispatch;
    vi.unstubAllEnvs();
    redis?.disconnect();
    trace.disable();
  });

  it("enqueues stored traces with their recorded rules and returns a failed upload to Redis with backoff", async () => {
    const revisions = await recordAndAcknowledge(["stored", "failed"]);
    streamRows(["failed", "stored"]);
    inputStorage.put.mockImplementation(async (reference) => {
      if ("traceId" in reference && reference.traceId === "failed")
        throw new Error("SlowDown");
      return { outcome: "stored", jsonLength: 10, key: "stored.json" };
    });
    const startedAt = Date.now();

    await eventsDispatchQueueProcessor(
      job([...revisions].map(([traceId, revision]) => ({ traceId, revision }))),
    );

    expect(topicsTraceAdd).toHaveBeenCalledTimes(1);
    expect(topicsTraceAdd.mock.calls[0][1].payload).toEqual({
      projectId,
      traceId: "stored",
      revision: revisions.get("stored"),
      transcriptS3Path: "stored.json",
      ruleIds: ["rule"],
    });
    expect(await readPending("stored")).toBeNull();
    const restored = await readPending("failed");
    expect(restored).toMatchObject({ rules: ["rule"], failed_cnt: 1 });
    // A fresh revision keeps the retry's transcript separate from the failed attempt.
    expect(restored.revision).not.toBe(revisions.get("failed"));
    const due = Number(
      await redis!.zscore(keysOf("failed").due, member("failed")),
    );
    expect(due).toBeGreaterThanOrEqual(startedAt + 5 * MINUTE_MS - 1_000);
    expect(due).toBeLessThanOrEqual(Date.now() + 5 * MINUTE_MS + 1_000);
  });

  it("counts a job's traces as lost only when its last attempt fails", async () => {
    const revisions = await recordAndAcknowledge(["first", "second"]);
    vi.mocked(getEventsDispatchEventStream).mockImplementation(() => {
      throw new Error("read failed");
    });
    const attempt = (attemptsMade: number) =>
      Object.assign(
        job(
          [...revisions].map(([traceId, revision]) => ({ traceId, revision })),
        ),
        { attemptsMade, opts: { attempts: 2 } },
      );
    const lost = [
      "langfuse.events_dispatch.trace_outcomes",
      2,
      { outcome: "lost", reason: "job_failed" },
    ];

    await expect(eventsDispatchQueueProcessor(attempt(0))).rejects.toThrow(
      "read failed",
    );
    expect(recordIncrement).not.toHaveBeenCalledWith(...lost);

    await expect(eventsDispatchQueueProcessor(attempt(1))).rejects.toThrow(
      "read failed",
    );
    expect(recordIncrement).toHaveBeenCalledWith(...lost);
  });

  it("keeps newer activity's revision and drops a trace after its last retry", async () => {
    const revisions = await recordAndAcknowledge(["newer", "exhausted"]);
    // New spans arrive for one trace while its job runs.
    await recordTraceActivity(projectId, [
      {
        traceId: "newer",
        spanStartTimeISO: new Date(2_000_000).toISOString(),
        ruleIds: ["other"],
        serializedEventBytes: 100,
      },
    ]);
    const newer = await readPending("newer");
    const newerDue = await redis!.zscore(keysOf("newer").due, member("newer"));
    streamRows(["exhausted", "newer"]);
    inputStorage.put.mockRejectedValue(new Error("SlowDown"));

    await eventsDispatchQueueProcessor(
      job([
        { traceId: "newer", revision: revisions.get("newer")! },
        {
          traceId: "exhausted",
          revision: revisions.get("exhausted")!,
          failedCount: 3,
        },
      ]),
    );

    expect(topicsTraceAdd).not.toHaveBeenCalled();
    expect(await readPending("newer")).toEqual({
      ...newer,
      rules: ["other", "rule"],
    });
    expect(await redis!.zscore(keysOf("newer").due, member("newer"))).toBe(
      newerDue,
    );
    expect(await readPending("exhausted")).toBeNull();
  });

  it("keeps a retry that is restored before the dispatcher acknowledges its revision", async () => {
    const revisions = await recordAndAcknowledge(["early"], false);
    streamRows(["early"]);
    inputStorage.put.mockRejectedValue(new Error("SlowDown"));

    await eventsDispatchQueueProcessor(
      job([{ traceId: "early", revision: revisions.get("early")! }]),
    );
    // The dispatcher's late acknowledgement of the dispatched revision.
    const { due, pending } = keysOf("early");
    await redis!.eval(
      ACKNOWLEDGE_RECORDING_SCRIPT,
      2,
      due,
      pending,
      member("early"),
      revisions.get("early")!,
    );

    const restored = await readPending("early");
    expect(restored).toMatchObject({ rules: ["rule"], failed_cnt: 1 });
    expect(restored.revision).not.toBe(revisions.get("early"));
  });

  it("reads a job's sessions in one events_full read, storing and enqueueing each and stopping a session over the row or byte limit", async () => {
    // Each of the heavy session's two rows carries half the byte limit in a tool definition.
    mockSessionReads(
      ["first", "crowded", "heavy", "second", "third"],
      { crowded: sessionDispatchConfig.maxSessionRows + 1, heavy: 2 },
      {
        heavy: () => ({
          tool_definitions: {
            search_orders: "x".repeat(
              sessionDispatchConfig.maxSessionBytes / 2,
            ),
          },
        }),
      },
    );

    const result = await eventsDispatchQueueProcessor(
      sessionJob(["first", "crowded", "heavy", "second", "third", "empty"]),
    );

    expect(result).toEqual({ enqueued: 3, too_large: 2, skipped: 1 });
    expect(
      sessionIdsOf(vi.mocked(getEventsDispatchSessionEventStream).mock.calls),
    ).toEqual([["first", "crowded", "heavy", "second", "third", "empty"]]);
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.events_dispatch.session_outcomes",
      1,
      { outcome: "too_large", reason: "too_many_observations" },
    );
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.events_dispatch.session_outcomes",
      1,
      { outcome: "too_large", reason: "too_many_bytes" },
    );
    expect(inputStorage.put).toHaveBeenCalledWith(
      { projectId, sessionId: "first", revision: "r1" },
      {
        transcript: expect.objectContaining({ threads: expect.any(Array) }),
        executionIssues: [],
        traceContext: {
          sessionId: "first",
          traceTimestamp: "2026-11-05T00:00:00.000Z",
          environment: "default",
          traceName: null,
        },
      },
    );
    expect(inputStorage.put).toHaveBeenCalledTimes(3);
    expect(
      vi.mocked(prisma.jobExecution.upsert).mock.calls[0][0].create,
    ).toMatchObject({
      jobConfigurationId: "session-rule",
      jobInputTraceId: null,
    });
    expect(judgeAdd).toHaveBeenCalledTimes(3);
    expect(
      judgeAdd.mock.calls.find(
        ([, { payload }]) => payload.sessionId === "first",
      )?.[1].payload,
    ).toEqual({
      type: "session-transcript",
      projectId,
      jobExecutionId: expect.any(String),
      sessionId: "first",
      revision: "r1",
      transcriptS3Path: "stored.json",
      evaluatorId: "evaluator",
      evaluationRuleId: "session-rule",
    });
    await expect(eventsDispatchQueueProcessor(sessionJob([]))).rejects.toThrow(
      "sessions",
    );
  });

  it("reads and assembles experiment sessions within the limits, without storing them or starting an eval, until the rate is 0", async () => {
    const limited = ["crowded", "heavy", "long"];
    const sessionIds = ["marked", "marked-with-rule", ...limited];
    const experimentJob = () =>
      sessionJob(sessionIds, {
        ...Object.fromEntries(
          sessionIds.map((id) => [id, [SESSION_EXPERIMENT_MARKER]]),
        ),
        "marked-with-rule": ["session-rule", SESSION_EXPERIMENT_MARKER],
      });
    mockSessionRows(
      sessionIds,
      { crowded: sessionDispatchConfig.maxSessionRows + 1 },
      {
        heavy: () => ({
          tool_definitions: {
            search_orders: "x".repeat(sessionDispatchConfig.maxSessionBytes),
          },
        }),
        long: () => ({
          input: JSON.stringify([
            { role: "user", content: "x".repeat(TRANSCRIPT_MAX_CHARACTERS) },
          ]),
        }),
      },
    );
    // The rate alone runs session jobs, without any allowlisted project.
    sharedEnv.LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS = [];
    env.LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL = 1;

    expect(await eventsDispatchQueueProcessor(experimentJob())).toEqual({
      built: 2,
      too_large: 3,
    });
    expect(
      sessionIdsOf(vi.mocked(getEventsDispatchSessionEventStream).mock.calls),
    ).toEqual([sessionIds]);
    // Load is measured like that of any other session: one read, every session's
    // rows, and the assembly of those within the row and byte limits.
    const readDurations = () =>
      sessionDispatchValues("read_duration_ms", { query: "payload" });
    expect(readDurations()).toHaveLength(1);
    expect(sessionDispatchValues("observations")).toEqual([
      1,
      1,
      sessionDispatchConfig.maxSessionRows + 1,
      1,
      1,
    ]);
    expect(sessionDispatchValues("assembly_duration_ms")).toHaveLength(3);
    expect(sessionDispatchValues("transcript_json_characters")).toHaveLength(3);
    vi.mocked(recordDistribution).mockClear();

    // An allowlisted project keeps the consumer running at a rate of 0.
    sharedEnv.LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS = originals.allowlist;
    env.LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL = 0;
    expect(await eventsDispatchQueueProcessor(experimentJob())).toEqual({
      skipped: sessionIds.length,
    });
    expect(getEventsDispatchSessionEventStream).toHaveBeenCalledTimes(1);
    expect(readDurations()).toEqual([]);
    expect(sessionDispatchValues("observations")).toEqual([]);
    expect(sessionDispatchValues("assembly_duration_ms")).toEqual([]);

    expect(
      prisma.evaluationRuleEvaluatorAssignment.findMany,
    ).not.toHaveBeenCalled();
    expect(inputStorage.put).not.toHaveBeenCalled();
    expect(prisma.jobExecution.upsert).not.toHaveBeenCalled();
    expect(judgeAdd).not.toHaveBeenCalled();
  });

  it("leaves internal-environment rows out of a mixed session's transcript", async () => {
    mockSessionReads(
      ["mixed"],
      { mixed: 3 },
      {
        mixed: (index) =>
          index === 1
            ? {
                environment: "llm-as-a-judge",
                input: JSON.stringify([
                  { role: "user", content: "judge prompt" },
                ]),
              }
            : {},
      },
    );

    const result = await eventsDispatchQueueProcessor(sessionJob(["mixed"]));

    expect(result).toEqual({ enqueued: 1 });
    const stored = JSON.stringify(inputStorage.put.mock.calls[0][1]);
    expect(stored).toContain('"text":"mixed"');
    expect(stored).not.toContain("judge prompt");
  });

  it("stores the earliest evaluated row's start as the session transcript's timestamp", async () => {
    // The job's minStart is 00:16:40; the read does not sort by start time.
    const rows = [
      { start_time: "1970-01-01 00:16:40.000000" },
      { start_time: "1970-01-01 00:15:10.000000" },
      {
        start_time: "1970-01-01 00:14:50.000000",
        environment: "llm-as-a-judge",
      },
      { start_time: "1970-01-01 00:16:00.000000" },
    ];
    mockSessionReads(
      ["partly-recorded"],
      { "partly-recorded": rows.length },
      { "partly-recorded": (index) => rows[index] },
    );

    await eventsDispatchQueueProcessor(sessionJob(["partly-recorded"]));

    expect(inputStorage.put.mock.calls[0][1].traceContext.traceTimestamp).toBe(
      "1970-01-01T00:15:10.000Z",
    );
  });

  it("records each session's streamed observations and assembly time, and the read time without assembly", async () => {
    vi.useFakeTimers({ toFake: ["performance"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    // The read stops collecting one row before the crowded session ends.
    const crowdedRows = sessionDispatchConfig.maxSessionRows + 2;
    mockSessionReads(
      ["first", "crowded", "oversized"],
      { crowded: crowdedRows },
      {
        oversized: () => ({ input: "x".repeat(TRANSCRIPT_MAX_CHARACTERS + 1) }),
      },
    );
    const rows = vi
      .mocked(getEventsDispatchSessionEventStream)
      .getMockImplementation()!;
    vi.mocked(getEventsDispatchSessionEventStream).mockImplementation(
      async function* (sessions) {
        for await (const row of rows(sessions)) {
          vi.advanceTimersByTime(1);
          // Lets a session that already ended assemble while the read is open.
          await new Promise((resolve) => setImmediate(resolve));
          yield row;
        }
      },
    );
    const assemble = vi
      .mocked(assembleSessionTranscript)
      .getMockImplementation()!;
    for (let session = 0; session < 2; session++)
      vi.mocked(assembleSessionTranscript).mockImplementationOnce((...args) => {
        vi.advanceTimersByTime(40);
        return assemble(...args);
      });

    await eventsDispatchQueueProcessor(
      sessionJob(["first", "crowded", "oversized"]),
    );

    expect(sessionDispatchValues("observations")).toEqual([1, crowdedRows, 1]);
    expect(sessionDispatchValues("assembly_duration_ms")).toEqual([40, 40]);
    // One millisecond per row; the first session's assembly ran inside the read.
    expect(
      sessionDispatchValues("read_duration_ms", { query: "payload" }),
    ).toEqual([crowdedRows + 2]);
    // An oversized transcript is measured although nothing is stored for it.
    expect(inputStorage.put).toHaveBeenCalledTimes(1);
    const characters = sessionDispatchValues("transcript_json_characters");
    expect(characters).toHaveLength(2);
    expect(characters[1]).toBeGreaterThan(TRANSCRIPT_MAX_CHARACTERS);
  });

  it("returns sessions whose transcript store or eval enqueue failed to Redis with backoff", async () => {
    const sessionIds = ["stored", "upload-failed", "enqueue-failed"];
    await recordSessionActivity(
      projectId,
      sessionIds.map((sessionId) => ({
        sessionId,
        spanStartTimeISO: new Date(1_000_000).toISOString(),
        ruleIds: ["session-rule"],
        serializedEventBytes: 100,
      })),
    );
    // The dispatcher acknowledges a session once its job is enqueued.
    for (const sessionId of sessionIds) {
      await redis!.hdel(sessionKeysOf(sessionId).pending, member(sessionId));
      await redis!.zrem(sessionKeysOf(sessionId).due, member(sessionId));
    }
    mockSessionReads(sessionIds);
    inputStorage.put.mockImplementation(async (reference) => {
      if ("sessionId" in reference && reference.sessionId === "upload-failed")
        throw new Error("SlowDown");
      return { outcome: "stored", jsonLength: 10, key: "stored.json" };
    });
    judgeAdd.mockImplementation(async (_name, { payload }) => {
      if (payload.sessionId === "enqueue-failed")
        throw new Error("Command timed out");
    });
    const startedAt = Date.now();

    const result = await eventsDispatchQueueProcessor(sessionJob(sessionIds));

    expect(result).toEqual({ enqueued: 1, failed: 2 });
    expect(await readSessionPending("stored")).toBeNull();
    for (const sessionId of ["upload-failed", "enqueue-failed"]) {
      const restored = await readSessionPending(sessionId);
      expect(restored).toMatchObject({
        rules: ["session-rule"],
        failed_cnt: 1,
      });
      // A fresh revision keeps the retry's transcript separate from the failed attempt.
      expect(restored.revision).not.toBe("r1");
      const due = Number(
        await redis!.zscore(sessionKeysOf(sessionId).due, member(sessionId)),
      );
      expect(due).toBeGreaterThanOrEqual(startedAt + 5 * MINUTE_MS - 1_000);
      expect(due).toBeLessThanOrEqual(Date.now() + 5 * MINUTE_MS + 1_000);
    }
  });

  it("skips a trace whose transcript is too large without marking its span as an error", async () => {
    streamRows(["large"]);
    inputStorage.put.mockResolvedValue({
      outcome: "too_large",
      jsonLength: TRANSCRIPT_MAX_CHARACTERS + 1,
    });

    const result = await eventsDispatchQueueProcessor(
      job([{ traceId: "large", revision: "r1" }]),
    );

    expect(result).toEqual({ too_large: 1 });
    expect(topicsTraceAdd).not.toHaveBeenCalled();
    const span = finishedSpans
      .getFinishedSpans()
      .find(({ name }) => name === "events-dispatch-trace");
    expect(span?.attributes["langfuse.events_dispatch.outcome"]).toBe(
      "too_large",
    );
    expect(span?.status.code).not.toBe(SpanStatusCode.ERROR);
  });

  it("skips traces whose recorded rules route to no consumer, still enqueueing Topics where rules apply", async () => {
    streamRows(["topics"]);

    const result = await eventsDispatchQueueProcessor(
      job([
        { traceId: "unrouted", revision: "r1", ruleIds: ["deleted-rule"] },
        { traceId: "topics", revision: "r2" },
      ]),
    );

    expect(result).toEqual({ skipped: 1, enqueued: 1 });
    expect(inputStorage.put).toHaveBeenCalledTimes(1);
    expect(topicsTraceAdd).toHaveBeenCalledTimes(1);
    expect(topicsTraceAdd.mock.calls[0][1].payload.traceId).toBe("topics");
  });

  it("skips trace evals for a trace without a transcript, still enqueueing Topics", async () => {
    streamRows(["full", "empty", "judge-only"], ["empty", "judge-only"]);

    const result = await eventsDispatchQueueProcessor(
      job([
        { traceId: "full", revision: "r1", ruleIds: ["rule", "judge"] },
        { traceId: "empty", revision: "r2", ruleIds: ["rule", "judge"] },
        { traceId: "judge-only", revision: "r3", ruleIds: ["judge"] },
      ]),
    );

    expect(result).toEqual({ enqueued: 2, skipped: 1 });
    expect(
      inputStorage.put.mock.calls.map(([reference]) => reference),
    ).toMatchObject([{ traceId: "full" }, { traceId: "empty" }]);
    expect(inputStorage.put.mock.calls[1][1].transcript).toBeNull();
    expect(
      topicsTraceAdd.mock.calls.map(([, { payload }]) => payload.traceId),
    ).toEqual(["full", "empty"]);
    expect(
      judgeAdd.mock.calls.map(([, { payload }]) => payload.traceId),
    ).toEqual(["full"]);
    expect(prisma.jobExecution.upsert).toHaveBeenCalledTimes(1);
  });
});
