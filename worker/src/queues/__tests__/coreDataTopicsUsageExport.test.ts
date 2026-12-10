import { randomUUID } from "node:crypto";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { supportedModels } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  createOrgProjectAndApiKey,
  StorageServiceFactory,
  storageKeys,
  type StorageService,
} from "@langfuse/shared/src/server";
import type { TopicSummary } from "@langfuse/shared/topics";
import { writeTopicSummaries } from "@langfuse/shared/topics/server";
import { env } from "../../env";
import { exportTopicsUsageHourly } from "../coreDataTopicsUsageExport";

const DAY_MS = 24 * 60 * 60 * 1000;
const todayUtc = new Date(
  Date.UTC(
    new Date().getUTCFullYear(),
    new Date().getUTCMonth(),
    new Date().getUTCDate(),
  ),
);
// Midnight UTC of the day `offset` days from today (negative = past).
const dayAt = (offset: number) =>
  new Date(todayUtc.getTime() + offset * DAY_MS);
const isoDay = (day: Date) => day.toISOString().slice(0, 10);
const atHour = (offset: number, hour: number, minute = 0) =>
  new Date(dayAt(offset).getTime() + (hour * 60 + minute) * 60 * 1000);

const KNOWN_MODEL = supportedModels.openai[0];

const EXPECTED_COLUMNS = [
  "projectId",
  "hour",
  "facetId",
  "facetVersion",
  "unitType",
  "triggerType",
  "processingState",
  "summaryModel",
  "embeddingModel",
  "summaryCount",
  "billableSummaryCount",
  "uniqueTraceCount",
  "uniqueSessionCount",
  "transcriptBytesSum",
  "inputTokensSum",
  "outputTokensSum",
  "inputCostSum",
  "outputCostSum",
  "totalCostSum",
];

describe("exportTopicsUsageHourly", () => {
  let s3Client: StorageService;
  let projectId: string;
  let uploadPrefix: string;

  beforeAll(() => {
    s3Client = StorageServiceFactory.getInstance({
      credentials: storageKeys(
        env.LANGFUSE_S3_EVENT_UPLOAD_ACCESS_KEY_ID,
        env.LANGFUSE_S3_EVENT_UPLOAD_SECRET_ACCESS_KEY,
      ),
      bucketName: env.LANGFUSE_S3_EVENT_UPLOAD_BUCKET,
      endpoint: env.LANGFUSE_S3_EVENT_UPLOAD_ENDPOINT,
      region: env.LANGFUSE_S3_EVENT_UPLOAD_REGION,
      forcePathStyle: env.LANGFUSE_S3_EVENT_UPLOAD_FORCE_PATH_STYLE === "true",
    });
  });

  beforeEach(async () => {
    uploadPrefix = `core-data-topics-usage-test/${randomUUID()}/`;
    ({ projectId } = await createOrgProjectAndApiKey());
    // Topics summaries only exist for projects with a TopicConfig created by day end.
    await prisma.topicConfig.create({
      data: {
        projectId,
        createdAt: dayAt(-60),
      },
    });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    const files = await s3Client.listFiles(uploadPrefix);
    if (files.length > 0) {
      await s3Client.deleteFiles(files.map((file) => file.file));
    }
  });

  const makeSummary = (
    overrides: Partial<TopicSummary> & { createdAt: string },
  ): TopicSummary => ({
    projectId,
    facetId: "facet-1",
    facetVersion: 1,
    traceId: randomUUID(),
    sessionId: null,
    triggerType: "rule",
    ruleIds: ["rule-secret"],
    executionId: "exec-1",
    environment: "customer-secret-env",
    traceName: "customer-secret-trace-name",
    // Intentionally weeks older than createdAt to verify backfill summaries
    // are bucketed by created_at rather than unit_start_time.
    unitStartTime: dayAt(-30).toISOString(),
    state: "complete",
    summary: "Customer PII summary text that must never be exported",
    embedding: [1, ...Array<number>(15).fill(0)],
    transcriptId: "transcript-1",
    transcriptVersion: "1",
    transcriptBytes: 500,
    summaryModel: KNOWN_MODEL,
    embeddingModel: KNOWN_MODEL,
    providedUsageDetails: {},
    usageDetails: {
      summary_input: 100,
      summary_input_cache_read: 20,
      summary_output: 30,
      embedding_input: 50,
      total: 200,
    },
    providedCostDetails: {},
    costDetails: {
      summary_input: 0.001,
      summary_output: 0.002,
      embedding_input: 0.0005,
      total: 0.0035,
    },
    metadata: { secret: "must-not-export" },
    ...overrides,
  });

  const dayKey = (day: Date) =>
    `${uploadPrefix}topicsFacetSummariesHourly/${isoDay(day).replaceAll("-", "/")}.jsonl`;

  const exists = async (key: string) =>
    (await s3Client.listFiles(key)).some((file) => file.file === key);

  const readDayRows = async (day: Date) => {
    const content = await s3Client.download(dayKey(day));
    return content
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((row) => row.projectId === projectId);
  };

  const spyOnDayUploads = () => {
    const uploadedDays: string[] = [];
    const original = s3Client.uploadFileBuffered.bind(s3Client);
    vi.spyOn(s3Client, "uploadFileBuffered").mockImplementation(
      async (args) => {
        const match = args.fileName.match(
          /topicsFacetSummariesHourly\/(\d{4})\/(\d{2})\/(\d{2})\.jsonl$/,
        );
        if (match) uploadedDays.push(match.slice(1).join("-"));
        return original(args);
      },
    );
    return uploadedDays;
  };

  it("exports closed UTC days with deterministic dedup, billable state parity, allowlisted models, and zero PII", async () => {
    const sharedTraceId = randomUUID();
    const otherTraceId = randomUUID();
    const sessionId = randomUUID();

    await writeTopicSummaries([
      // Two writes for the SAME unit on day -3: LIMIT 1 BY keeps only the
      // latest write deterministically, independent of background merge timing.
      makeSummary({
        createdAt: atHour(-3, 10, 5).toISOString(),
        traceId: sharedTraceId,
        transcriptBytes: 999,
      }),
      makeSummary({
        createdAt: atHour(-3, 10, 20).toISOString(),
        traceId: sharedTraceId,
        transcriptBytes: 500,
      }),
      // Distinct second trace in the same hour:
      makeSummary({
        createdAt: atHour(-3, 10, 45).toISOString(),
        traceId: otherTraceId,
      }),
      // Two distinct custom models in the same bucket collapse into one "__invalid__" row:
      makeSummary({
        createdAt: atHour(-3, 10, 15).toISOString(),
        facetId: "facet-custom",
        summaryModel: "acme-private-summary-v1",
        embeddingModel: "acme-private-embed-v1",
        usageDetails: { summary_input: 10, summary_output: 5, total: 15 },
        costDetails: { summary_input: 0.01, summary_output: 0.02, total: 0.03 },
      }),
      makeSummary({
        createdAt: atHour(-3, 10, 30).toISOString(),
        facetId: "facet-custom",
        summaryModel: "acme-private-summary-v2",
        embeddingModel: "acme-private-embed-v2",
        usageDetails: { summary_input: 20, summary_output: 15, total: 35 },
        costDetails: { summary_input: 0.03, summary_output: 0.04, total: 0.07 },
      }),
      // Session summary with empty embedding_model -> uniqueTraceCount 0, uniqueSessionCount 1, embeddingModel null:
      makeSummary({
        createdAt: atHour(-3, 11, 0).toISOString(),
        traceId: null,
        sessionId,
        traceName: "",
        triggerType: "snapshot",
        state: "not_applicable",
        summary: "",
        embedding: [],
        embeddingModel: "",
        usageDetails: { summary_input: 40, summary_output: 10, total: 50 },
        costDetails: { summary_input: 0.004, summary_output: 0.001 },
      }),
      // insufficient_input is still billable:
      makeSummary({
        createdAt: atHour(-3, 12, 0).toISOString(),
        state: "insufficient_input",
        summary: "",
        embedding: [],
        embeddingModel: "",
        usageDetails: { summary_input: 12, summary_output: 3 },
        costDetails: {},
      }),
      // Non-billable states (written without a model call) have billableSummaryCount = 0 and null models:
      makeSummary({
        createdAt: atHour(-3, 13, 0).toISOString(),
        state: "empty_input",
        summary: "",
        embedding: [],
        summaryModel: "",
        embeddingModel: "",
        usageDetails: {},
        costDetails: {},
      }),
      makeSummary({
        createdAt: atHour(-3, 13, 15).toISOString(),
        state: "input_too_large",
        summary: "",
        embedding: [],
        summaryModel: "",
        embeddingModel: "",
        usageDetails: {},
        costDetails: {},
      }),
      // Day -1 boundary row:
      makeSummary({
        createdAt: atHour(-1, 0, 0).toISOString(),
      }),
      // Before look-back window (day -4) and open current UTC day must NOT be exported:
      makeSummary({
        createdAt: atHour(-4, 12, 0).toISOString(),
      }),
      makeSummary({
        createdAt: new Date().toISOString(),
      }),
    ]);

    await exportTopicsUsageHourly({ s3Client, uploadPrefix });

    // Window boundaries: days -3, -2, -1 exist; day -4 and today do not.
    expect(await exists(dayKey(dayAt(-4)))).toBe(false);
    expect(await exists(dayKey(dayAt(-3)))).toBe(true);
    expect(await exists(dayKey(dayAt(-2)))).toBe(true);
    expect(await exists(dayKey(dayAt(-1)))).toBe(true);
    expect(await exists(dayKey(dayAt(0)))).toBe(false);

    // Day -2 had no rows for this project, still has an object.
    expect(await readDayRows(dayAt(-2))).toEqual([]);

    const dayMinus3 = await readDayRows(dayAt(-3));
    expect(dayMinus3).toHaveLength(6);

    // Strict zero-PII column check: exact 19 columns, no customer text/models/envs.
    for (const row of dayMinus3) {
      expect(Object.keys(row)).toEqual(EXPECTED_COLUMNS);
      const serialized = JSON.stringify(row);
      expect(serialized).not.toContain("Customer PII");
      expect(serialized).not.toContain("acme-private");
      expect(serialized).not.toContain("customer-secret");
      expect(serialized).not.toContain("must-not-export");
      expect(serialized).not.toContain("rule-secret");
    }

    const byKey = (facetId: string, state: string) =>
      dayMinus3.find(
        (row) => row.facetId === facetId && row.processingState === state,
      );

    // Same-day duplicate write for sharedTraceId was deduplicated to its latest
    // version (transcriptBytes 500), yielding 2 distinct summaries total.
    const completeRow = byKey("facet-1", "complete");
    expect(completeRow).toMatchObject({
      projectId,
      hour: `${isoDay(dayAt(-3))}T10:00:00.000Z`,
      facetId: "facet-1",
      facetVersion: 1,
      unitType: "trace",
      triggerType: "rule",
      processingState: "complete",
      summaryModel: KNOWN_MODEL,
      embeddingModel: KNOWN_MODEL,
      summaryCount: 2,
      billableSummaryCount: 2,
      uniqueTraceCount: 2,
      uniqueSessionCount: 0,
      transcriptBytesSum: 1000,
      inputTokensSum: 340, // (100 + 20 + 50) * 2
      outputTokensSum: 60, // 30 * 2
    });
    expect(completeRow?.inputCostSum).toBeCloseTo(0.003, 9);
    expect(completeRow?.outputCostSum).toBeCloseTo(0.004, 9);
    expect(completeRow?.totalCostSum).toBeCloseTo(0.007, 9);

    // Two distinct custom models collapsed to one "__invalid__" row (no duplicate keys).
    const customRow = byKey("facet-custom", "complete");
    expect(customRow).toMatchObject({
      summaryModel: "__invalid__",
      embeddingModel: "__invalid__",
      summaryCount: 2,
      billableSummaryCount: 2,
      inputTokensSum: 30,
      outputTokensSum: 20,
    });
    expect(customRow?.inputCostSum).toBeCloseTo(0.04, 9);
    expect(customRow?.outputCostSum).toBeCloseTo(0.06, 9);
    expect(customRow?.totalCostSum).toBeCloseTo(0.1, 9);

    // Session summary with not_applicable is billable, trace count is 0, session count is 1.
    expect(byKey("facet-1", "not_applicable")).toMatchObject({
      unitType: "session",
      triggerType: "snapshot",
      summaryModel: KNOWN_MODEL,
      embeddingModel: null,
      summaryCount: 1,
      billableSummaryCount: 1,
      uniqueTraceCount: 0,
      uniqueSessionCount: 1,
      inputTokensSum: 40,
      outputTokensSum: 10,
    });

    // insufficient_input is billable.
    expect(byKey("facet-1", "insufficient_input")).toMatchObject({
      summaryCount: 1,
      billableSummaryCount: 1,
      embeddingModel: null,
    });

    // empty_input and input_too_large are excluded from billableSummaryCount.
    expect(byKey("facet-1", "empty_input")).toMatchObject({
      summaryModel: null,
      embeddingModel: null,
      summaryCount: 1,
      billableSummaryCount: 0,
    });
    expect(byKey("facet-1", "input_too_large")).toMatchObject({
      summaryModel: null,
      embeddingModel: null,
      summaryCount: 1,
      billableSummaryCount: 0,
    });

    expect(await readDayRows(dayAt(-1))).toHaveLength(1);
  });

  it("skips existing day objects without rewriting and fills missed days after a failed run", async () => {
    await writeTopicSummaries([
      makeSummary({ createdAt: atHour(-2, 8).toISOString() }),
      makeSummary({ createdAt: atHour(-1, 8).toISOString() }),
    ]);

    await s3Client.uploadFile({
      fileName: dayKey(dayAt(-3)),
      fileType: "application/x-ndjson",
      data: "existing\n",
    });

    const original = s3Client.uploadFileBuffered.bind(s3Client);
    vi.spyOn(s3Client, "uploadFileBuffered").mockImplementation(
      async (args) => {
        if (args.fileName === dayKey(dayAt(-1))) {
          throw new Error("upload failed");
        }
        return original(args);
      },
    );

    await expect(
      exportTopicsUsageHourly({ s3Client, uploadPrefix }),
    ).rejects.toThrow("upload failed");

    expect(await s3Client.download(dayKey(dayAt(-3)))).toBe("existing\n");
    expect(await exists(dayKey(dayAt(-2)))).toBe(true);
    expect(await exists(dayKey(dayAt(-1)))).toBe(false);

    vi.restoreAllMocks();
    const uploadedDays = spyOnDayUploads();
    await exportTopicsUsageHourly({ s3Client, uploadPrefix });

    expect(uploadedDays).toEqual([isoDay(dayAt(-1))]);
    expect(await readDayRows(dayAt(-1))).toHaveLength(1);

    // Subsequent run finds all 3 days and writes nothing.
    uploadedDays.length = 0;
    await exportTopicsUsageHourly({ s3Client, uploadPrefix });
    expect(uploadedDays).toEqual([]);
  });
});
