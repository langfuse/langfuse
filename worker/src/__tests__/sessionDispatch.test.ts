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
import { fetchEvalRules } from "../features/evaluation/fetchEvalRules";
import { processOtelEvents } from "../features/otel-ingestion/processOtelEvents";
import { processRustOtelEvents } from "../features/otel-ingestion/processRustOtelEvents";
import {
  recordSessionActivity,
  type SessionSpanActivity,
} from "../features/sessionDispatch/sessionRecording";
import { ClickhouseWriter } from "../services/ClickhouseWriter";
import type { IngestionService } from "../services/IngestionService";

// Shared code reads its own env copy at load, so the allowlist is set before any import.
const allowlist = vi.hoisted(() => {
  const ingestion = crypto.randomUUID();
  const invalidation = crypto.randomUUID();
  const withoutRules = crypto.randomUUID();
  vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "DEV");
  vi.stubEnv(
    "LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS",
    `${ingestion},${invalidation},${withoutRules}`,
  );
  vi.stubEnv("LANGFUSE_EVENTS_DISPATCH_ENABLED", "true");
  vi.stubEnv("LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED", "false");
  return { ingestion, invalidation, withoutRules };
});
afterAll(() => vi.unstubAllEnvs());

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  recordIncrement: vi.fn(),
}));
vi.mock("../features/sessionDispatch/sessionRecording", () => ({
  recordSessionActivity: vi.fn(),
}));
vi.mock("../features/evaluation/fetchEvalRules", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("../features/evaluation/fetchEvalRules")
    >();
  return { ...actual, fetchEvalRules: vi.fn(actual.fetchEvalRules) };
});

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

/** Native returns filter rows only when columns are requested. */
const ingestRust: Ingest = async (projectId) => {
  const complete = async (
    _media: unknown,
    _lookups: unknown,
    _overflowLimit: unknown,
    filterColumns?: string[],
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

async function createProjectWithSessionRule(id?: string) {
  const { projectId } = await createOrgProjectAndApiKey({ projectId: id });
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
  let allowlisted: Awaited<ReturnType<typeof createProjectWithSessionRule>>;
  beforeAll(async () => {
    allowlisted = await createProjectWithSessionRule(allowlist.ingestion);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
  });

  it.each([
    { processor: "typescript", ingest: ingestTypeScript },
    { processor: "rust", ingest: ingestRust },
  ])(
    "buffers accepted spans of allowlisted sessions with their matching rules ($processor)",
    async ({ ingest }) => {
      const unlisted = await createProjectWithSessionRule();
      const recorded = captureRecordedActivity();

      await ingest(unlisted.projectId);
      expect(recordSessionActivity).not.toHaveBeenCalled();

      await ingest(allowlisted.projectId);
      expect(recorded).toEqual([
        [
          allowlisted.projectId,
          [
            {
              sessionId: "session-a",
              spanStartTimeISO: spans[0].startTimeISO,
              ruleIds: [allowlisted.ruleId],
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
    const { projectId } = await createProjectWithSessionRule(
      allowlist.withoutRules,
    );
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
    vi.spyOn(ClickhouseWriter, "getNativeInstance").mockReturnValue({
      addToQueue: () => {},
    } as unknown as ClickhouseWriter);
    const complete = vi.spyOn(RustOtelBatch.prototype, "complete");
    const recorded = captureRecordedActivity();
    // An over-length session ID is never sampled, even at a sampling rate of 1.
    for (const [sessionId, sampled] of [
      ["s".repeat(201), false],
      ["session-native", true],
    ] as const) {
      const spansOfOneSession = ["1", "2"].map((index) => ({
        traceId: "b".repeat(32),
        spanId: index.padStart(16, "0"),
        name: "match",
        attributes: [{ key: "session.id", value: { stringValue: sessionId } }],
      }));
      const batch = await prepareOtelJson(
        Buffer.from(
          JSON.stringify([{ scopeSpans: [{ spans: spansOfOneSession }] }]),
        ),
        false,
      );
      const process = vi.spyOn(batch, "process");
      try {
        await processRustOtelEvents({
          batch,
          context: {
            projectId: allowlisted.projectId,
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

      expect((await process.mock.results[0].value).sessionIds).toEqual([
        sessionId,
      ]);
      expect(fetchEvalRules).toHaveBeenLastCalledWith(
        allowlisted.projectId,
        expect.objectContaining({ includeSessionTranscriptRules: sampled }),
      );
      const [, , , evaluationFilterColumns] = complete.mock.lastCall!;
      expect(evaluationFilterColumns !== undefined).toBe(sampled);
    }
    // The project samples no traces, so only the sampled session gets its spans measured.
    expect(
      recorded.flatMap(([, activity]) =>
        activity.map(({ serializedEventBytes }) => serializedEventBytes > 0),
      ),
    ).toEqual([true, true]);
  });

  it("drops the cached gate answer when a rule change invalidates eval configs", async () => {
    const { projectId, ruleId } = await createProjectWithSessionRule(
      allowlist.invalidation,
    );
    expect(await getSessionEvalsProcessingSampling(projectId)).toBe(1);

    await prisma.evaluationRule.update({
      where: { id: ruleId },
      data: { status: JobConfigState.INACTIVE },
    });
    await invalidateProjectEvalConfigCaches(projectId);

    expect(await getSessionEvalsProcessingSampling(projectId)).toBe(0);
  });
});
