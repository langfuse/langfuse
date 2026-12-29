import { createRequire } from "node:module";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { prepareOtelJson, RustOtelBatch } from "@langfuse/native";
import {
  EvalTargetObject,
  EvalTemplateType,
  JobConfigState,
  observationEvalFilterRecordColumns,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  createEvent,
  createOrgProjectAndApiKey,
  getSessionEvalsProcessingSampling,
  invalidateProjectEvalConfigCaches,
  recordIncrement,
  setNoEvalConfigsCache,
  type OtelIngestionProcessor,
} from "@langfuse/shared/src/server";
import type { env as SharedEnv } from "@langfuse/shared/src/env";
import { env } from "../env";
import { fetchEvalRules } from "../features/evaluation/fetchEvalRules";
import { processOtelEvents } from "../features/otel-ingestion/processOtelEvents";
import { processRustOtelEvents } from "../features/otel-ingestion/processRustOtelEvents";
import { SESSION_EXPERIMENT_MARKER } from "../features/eventsDispatch/session/experiment";
import {
  recordSessionActivity,
  type SessionSpanActivity,
} from "../features/eventsDispatch/session/recording";
import { isSessionDispatchSampled } from "../features/eventsDispatch/session/sampling";
import { ClickhouseWriter } from "../services/ClickhouseWriter";
import type { IngestionService } from "../services/IngestionService";

// Shared code reads its own env copy at load, so the region is set before any import.
vi.hoisted(() => {
  vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "DEV");
  vi.stubEnv("LANGFUSE_EVENTS_DISPATCH_ENABLED", "true");
  vi.stubEnv("LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED", "false");
});
afterAll(() => vi.unstubAllEnvs());

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  recordIncrement: vi.fn(),
}));
vi.mock("../features/eventsDispatch/session/recording", () => ({
  recordSessionActivity: vi.fn(),
}));
vi.mock("../features/evaluation/fetchEvalRules", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../features/evaluation/fetchEvalRules")
    >();
  return { ...actual, fetchEvalRules: vi.fn(actual.fetchEvalRules) };
});

// The copy that shared code reads; an ESM import resolves to another one.
const sharedEnv = createRequire(import.meta.url)("@langfuse/shared/src/env")
  .env as typeof SharedEnv;

const spans = [
  { sessionId: "session-a", name: "match" },
  { sessionId: "session-a", name: "other" },
  { sessionId: null, name: "match" },
  { sessionId: "s".repeat(201), name: "match" },
].map((span, index) => ({
  ...span,
  spanId: `span-${index}`,
  traceId: `trace-${index}`,
  startTimeISO: new Date(Date.UTC(2026, 11, 17, 10, 0, index)).toISOString(),
}));

type Ingest = (projectId: string) => Promise<void>;

const eventRow = (projectId: string, span: (typeof spans)[number]) =>
  createEvent({
    project_id: projectId,
    trace_id: span.traceId,
    span_id: span.spanId,
    name: span.name,
    session_id: span.sessionId,
    environment: "production",
  });

const ingestTypeScript: Ingest = async (projectId) => {
  await processOtelEvents({
    processor: {
      processToEvent: () =>
        spans.map(({ traceId, spanId, startTimeISO, sessionId }) => ({
          projectId,
          traceId,
          spanId,
          startTimeISO,
          sessionId,
        })),
    } as unknown as OtelIngestionProcessor,
    ingestionService: {
      createEventRecord: async ({ spanId }: { spanId: string }) =>
        eventRow(
          projectId,
          spans.find((span) => span.spanId === spanId)!,
        ),
      writeEventRecord: async (record: unknown) => record,
    } as unknown as IngestionService,
    resourceSpans: [],
    projectId,
    fileKey: "session-dispatch.json",
    shouldWriteToEventsTable: true,
  });
};

/** Native returns filter rows only for requested columns, and session IDs only with session activity IDs. */
const ingestRust: Ingest = async (projectId) => {
  const complete = async (
    _media: unknown,
    _lookups: unknown,
    _overflowLimit: unknown,
    filterColumns?: string[],
    _traceActivityIds?: string[],
    sessionActivityIds?: string[],
  ) => ({
    finalized: {
      events: spans.map((span) => ({
        event: {
          ids: {
            project_id: projectId,
            trace_id: span.traceId,
            id: span.spanId,
          },
        },
        traceId: span.traceId,
        startTimeIso: span.startTimeISO,
        environment: "production",
        sessionId: sessionActivityIds && (span.sessionId ?? undefined),
      })),
      evaluationFilterRows: filterColumns && [
        JSON.stringify(
          spans.map((span) => {
            const row: Record<string, unknown> = eventRow(projectId, span);
            return Object.fromEntries(
              filterColumns.map((column) => [column, row[column]]),
            );
          }),
        ),
      ],
    },
    overflowRequests: [],
  });
  vi.spyOn(ClickhouseWriter, "getNativeInstance").mockReturnValue({
    addToQueue: () => {},
  } as unknown as ClickhouseWriter);
  await processRustOtelEvents({
    batch: {
      process: async () => ({
        batch: { complete, dispose: async () => {} },
        mediaRequests: [],
        lookupRequests: [],
        traceIds: spans.map(({ traceId }) => traceId),
        sessionIds: [
          ...new Set(spans.flatMap(({ sessionId }) => sessionId ?? [])),
        ],
      }),
    } as never,
    context: {
      projectId,
      fileKey: "session-dispatch.json",
      ingestionApiKey: "",
      ingestionSdkName: "test",
      ingestionSdkVersion: "test",
      now: spans[0].startTimeISO,
      isLangfuseInternal: false,
    },
  });
};

/** Two spans per session through the native batch; returns the mocked-out steps' arguments. */
async function ingestNative(projectId: string, sessionIds: string[]) {
  vi.spyOn(ClickhouseWriter, "getNativeInstance").mockReturnValue({
    addToQueue: () => {},
  } as unknown as ClickhouseWriter);
  const complete = vi.spyOn(RustOtelBatch.prototype, "complete");
  const nativeSpans = sessionIds.flatMap((sessionId, session) =>
    ["1", "2"].map((index) => ({
      traceId: "b".repeat(32),
      spanId: `${session}${index}`.padStart(16, "0"),
      name: "match",
      attributes: [{ key: "session.id", value: { stringValue: sessionId } }],
    })),
  );
  const batch = await prepareOtelJson(
    Buffer.from(JSON.stringify([{ scopeSpans: [{ spans: nativeSpans }] }])),
    false,
  );
  const process = vi.spyOn(batch, "process");
  try {
    await processRustOtelEvents({
      batch,
      context: {
        projectId,
        fileKey: "session-dispatch-native.json",
        ingestionApiKey: "",
        ingestionSdkName: "test",
        ingestionSdkVersion: "test",
        now: spans[0].startTimeISO,
        isLangfuseInternal: false,
      },
    });
  } finally {
    await batch.dispose();
  }
  const [, , , filterColumns] = complete.mock.lastCall!;
  return {
    batchSessionIds: (await process.mock.results[0].value).sessionIds,
    filterColumns,
  };
}

async function createProjectWithSessionRule() {
  const { projectId } = await createOrgProjectAndApiKey();
  const evaluator = await prisma.evaluator.create({
    data: {
      projectId,
      name: "session-judge",
      type: EvalTemplateType.LLM_AS_JUDGE,
      versions: { create: { version: 1, prompt: "Rate {{transcript}}" } },
    },
  });
  const rule = await prisma.evaluationRule.create({
    data: {
      projectId,
      name: "session-rule",
      status: JobConfigState.ACTIVE,
      targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      filter: [
        { column: "name", type: "string", operator: "=", value: "match" },
      ],
      sampling: 1,
      delay: 0,
      assignments: { create: { projectId, evaluatorId: evaluator.id } },
    },
  });
  return { projectId, ruleId: rule.id };
}

function captureRecordedActivity() {
  const recorded: [string, SessionSpanActivity[]][] = [];
  vi.mocked(recordSessionActivity).mockImplementation(
    async (projectId, activity) => {
      recorded.push([
        projectId,
        structuredClone([...activity]).sort((a, b) =>
          a.spanStartTimeISO.localeCompare(b.spanStartTimeISO),
        ),
      ]);
    },
  );
  return recorded;
}

describe("session recording at ingestion", () => {
  let project: Awaited<ReturnType<typeof createProjectWithSessionRule>>;
  beforeAll(async () => {
    project = await createProjectWithSessionRule();
  });
  const originalSharedRegion = sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  const originalExperimentRate =
    env.LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL;
  afterEach(() => {
    env.LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL =
      originalExperimentRate;
    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalSharedRegion;
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it.each([
    { processor: "typescript", ingest: ingestTypeScript },
    { processor: "rust", ingest: ingestRust },
  ])(
    "buffers accepted spans of sessions with their matching rules on Langfuse Cloud only ($processor)",
    async ({ ingest }) => {
      const recorded = captureRecordedActivity();

      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      await ingest(project.projectId);
      expect(recordSessionActivity).not.toHaveBeenCalled();

      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalSharedRegion;
      await ingest(project.projectId);
      expect(recorded).toEqual([
        [
          project.projectId,
          [
            {
              sessionId: "session-a",
              spanStartTimeISO: spans[0].startTimeISO,
              ruleIds: [project.ruleId],
              serializedEventBytes: expect.any(Number),
            },
            {
              sessionId: "session-a",
              spanStartTimeISO: spans[1].startTimeISO,
              ruleIds: [],
              serializedEventBytes: expect.any(Number),
            },
          ],
        ],
      ]);
      expect(
        vi
          .mocked(recordIncrement)
          .mock.calls.filter(
            ([name]) => name === "langfuse.session_dispatch.skipped_spans",
          ),
      ).toEqual([
        [
          "langfuse.session_dispatch.skipped_spans",
          1,
          { reason: "session_id_too_long" },
        ],
      ]);
    },
  );

  it("records admitted sessions with no rule IDs when no session rule is fetched", async () => {
    const { projectId } = await createProjectWithSessionRule();
    // The gate admits the session while the cached absence hides its rule.
    await setNoEvalConfigsCache(projectId, "sessionTranscriptBased");
    const recorded = captureRecordedActivity();

    await ingestTypeScript(projectId);
    await ingestRust(projectId);

    const admitted = spans.slice(0, 2).map(({ sessionId, startTimeISO }) => ({
      sessionId,
      spanStartTimeISO: startTimeISO,
      ruleIds: [],
      serializedEventBytes: expect.any(Number),
    }));
    expect(recorded).toEqual([
      [projectId, admitted],
      [projectId, admitted],
    ]);
  });

  it("fetches session rules and filter rows and weighs spans on the Rust path only for a sampled session", async () => {
    const recorded = captureRecordedActivity();
    // An over-length session ID is never sampled, even at a sampling rate of 1.
    for (const [sessionId, sampled] of [
      ["s".repeat(201), false],
      ["session-native", true],
    ] as const) {
      const { batchSessionIds, filterColumns } = await ingestNative(
        project.projectId,
        [sessionId],
      );
      expect(batchSessionIds).toEqual([sessionId]);
      expect(fetchEvalRules).toHaveBeenLastCalledWith(
        project.projectId,
        expect.objectContaining({ includeSessionTranscriptRules: sampled }),
      );
      expect(filterColumns).toEqual(
        sampled ? observationEvalFilterRecordColumns : undefined,
      );
    }
    // Native returns session IDs without a sampled session too, so both over-length spans count.
    expect(
      vi
        .mocked(recordIncrement)
        .mock.calls.filter(
          ([name]) => name === "langfuse.session_dispatch.skipped_spans",
        ),
    ).toHaveLength(2);
    // The project samples no traces, so only the sampled session gets its spans measured.
    expect(
      recorded.flatMap(([, activity]) =>
        activity.map(({ serializedEventBytes }) => serializedEventBytes > 0),
      ),
    ).toEqual([true, true]);
  });

  it.each([
    { processor: "typescript", ingest: ingestTypeScript },
    { processor: "rust", ingest: ingestRust },
  ])(
    "at the experimental rate, records only the marker without session evals and real rules with them ($processor)",
    async ({ ingest }) => {
      env.LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL = 1;
      const recorded = captureRecordedActivity();

      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      await ingest(project.projectId);
      sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = originalSharedRegion;
      await ingest(project.projectId);

      expect(
        recorded.map(([projectId, activity]) => [
          projectId,
          activity.map(({ sessionId, ruleIds }) => ({ sessionId, ruleIds })),
        ]),
      ).toEqual([
        [
          project.projectId,
          Array(2).fill({
            sessionId: "session-a",
            ruleIds: [SESSION_EXPERIMENT_MARKER],
          }),
        ],
        [
          project.projectId,
          [
            { sessionId: "session-a", ruleIds: [project.ruleId] },
            { sessionId: "session-a", ruleIds: [] },
          ],
        ],
      ]);
    },
  );

  it("weighs every span the experiment records on the Rust path, without copying its rows for evaluation", async () => {
    const samplingRate = 0.5;
    env.LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL =
      samplingRate;
    sharedEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    const recorded = captureRecordedActivity();
    const sessionIds = Array.from({ length: 10 }, (_, i) => `session-${i}`);
    const sampled = sessionIds.filter((id) =>
      isSessionDispatchSampled(id, samplingRate),
    );
    expect(sampled.length).toBeGreaterThan(0);
    expect(sampled.length).toBeLessThan(sessionIds.length);

    const { filterColumns } = await ingestNative(project.projectId, sessionIds);

    // Any requested column makes native hold a full copy of every row.
    expect(filterColumns).toBeUndefined();
    const activity = recorded.flatMap(([, spans]) => spans);
    expect(activity.map(({ sessionId }) => sessionId).sort()).toEqual(
      sampled.flatMap((id) => [id, id]).sort(),
    );
    // A span counted as 0 bytes would bypass the dispatcher's byte limits.
    for (const { serializedEventBytes } of activity)
      expect(serializedEventBytes).toBeGreaterThan(0);
  });

  it("drops the cached gate answer when a rule change invalidates eval configs", async () => {
    const { projectId, ruleId } = await createProjectWithSessionRule();
    expect(await getSessionEvalsProcessingSampling(projectId)).toBe(1);

    await prisma.evaluationRule.update({
      where: { id: ruleId },
      data: { status: JobConfigState.INACTIVE },
    });
    await invalidateProjectEvalConfigCaches(projectId);

    expect(await getSessionEvalsProcessingSampling(projectId)).toBe(0);
  });
});
