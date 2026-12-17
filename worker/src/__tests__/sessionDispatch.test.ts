import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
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
  type OtelIngestionProcessor,
} from "@langfuse/shared/src/server";
import { createMockSchedulerDeps } from "../features/evaluation/observationEval/__tests__/fixtures";
import type { EvalWrites } from "../features/evaluation/scheduleEvals";
import { processOtelEvents } from "../features/otel-ingestion/processOtelEvents";
import { processRustOtelEvents } from "../features/otel-ingestion/processRustOtelEvents";
import type { SessionSpanActivity } from "../features/sessionDispatch/sessionRecording";
import type { IngestionService } from "../services/IngestionService";

// Shared code reads its own env copy at load, so the allowlist is set before any import.
const allowlist = vi.hoisted(() => {
  const ingestion = crypto.randomUUID();
  const invalidation = crypto.randomUUID();
  vi.stubEnv("NEXT_PUBLIC_LANGFUSE_CLOUD_REGION", "DEV");
  vi.stubEnv(
    "LANGFUSE_SESSION_EVALS_ENABLED_PROJECT_IDS",
    `${ingestion},${invalidation}`,
  );
  vi.stubEnv("LANGFUSE_EVENTS_DISPATCH_ENABLED", "true");
  vi.stubEnv("LANGFUSE_OTEL_MEDIA_UPLOAD_ENABLED", "false");
  return { ingestion, invalidation };
});
afterAll(() => vi.unstubAllEnvs());

vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  recordIncrement: vi.fn(),
}));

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

type Ingest = (
  projectId: string,
  evalWrites: () => EvalWrites,
) => Promise<void>;

const eventRow = (projectId: string, span: (typeof spans)[number]) =>
  createEvent({
    project_id: projectId,
    trace_id: span.traceId,
    span_id: span.spanId,
    name: span.name,
    session_id: span.sessionId,
    environment: "production",
  });

const ingestTypeScript: Ingest = async (projectId, evalWrites) => {
  await processOtelEvents({
    evalWrites,
    processor: {
      processToEvent: () =>
        spans.map(({ traceId, spanId, startTimeISO }) => ({
          projectId,
          traceId,
          spanId,
          startTimeISO,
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
const ingestRust: Ingest = async (projectId, evalWrites) => {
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
  await processRustOtelEvents({
    batch: {
      process: async () => ({
        batch: { complete, dispose: async () => {} },
        mediaRequests: [],
        lookupRequests: [],
        traceIds: spans.map(({ traceId }) => traceId),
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
    writes: {
      uploadMedia: vi.fn(),
      linkMedia: vi.fn(),
      evalWrites,
      writeEvent: () => {},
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

describe("session recording at ingestion", () => {
  let allowlisted: Awaited<ReturnType<typeof createProjectWithSessionRule>>;
  beforeAll(async () => {
    allowlisted = await createProjectWithSessionRule(allowlist.ingestion);
  });
  afterEach(() => vi.clearAllMocks());

  it.each([
    { processor: "typescript", ingest: ingestTypeScript },
    { processor: "rust", ingest: ingestRust },
  ])(
    "buffers accepted spans of allowlisted sessions with their matching rules ($processor)",
    async ({ ingest }) => {
      const unlisted = await createProjectWithSessionRule();
      const recorded: [string, SessionSpanActivity[]][] = [];
      const evalWrites = vi.fn((): EvalWrites => ({
        ...createMockSchedulerDeps(),
        recordTraceActivity: vi.fn(),
        recordSessionActivity: async (projectId, activity) => {
          recorded.push([projectId, structuredClone([...activity])]);
        },
      }));

      await ingest(unlisted.projectId, evalWrites);
      expect(evalWrites).not.toHaveBeenCalled();

      await ingest(allowlisted.projectId, evalWrites);
      expect(recorded).toHaveLength(1);
      const [projectId, activity] = recorded[0];
      expect(projectId).toBe(allowlisted.projectId);
      expect(
        activity.sort((a, b) =>
          a.spanStartTimeISO.localeCompare(b.spanStartTimeISO),
        ),
      ).toEqual([
        {
          sessionId: "session-a",
          spanStartTimeISO: spans[0].startTimeISO,
          ruleIds: [allowlisted.ruleId],
        },
        {
          sessionId: "session-a",
          spanStartTimeISO: spans[1].startTimeISO,
          ruleIds: [],
        },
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
