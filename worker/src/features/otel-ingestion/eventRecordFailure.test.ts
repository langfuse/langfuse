import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { prepareOtelJson } from "@langfuse/native";
import { Prisma, prisma } from "@langfuse/shared/src/db";
import {
  recordIncrement,
  type OtelIngestionProcessor,
} from "@langfuse/shared/src/server";
import { IngestionService } from "../../services/IngestionService";
import type { EvalWrites } from "../evaluation/scheduleEvals";
import { processOtelEvents } from "./processOtelEvents";
import { processRustOtelEvents } from "./processRustOtelEvents";

// Nothing listens on port 1, so every query fails as in a Postgres outage.
vi.mock("@langfuse/shared/src/db", async (importOriginal) => {
  const db = await importOriginal<typeof import("@langfuse/shared/src/db")>();
  return {
    ...db,
    prisma: new db.PrismaClient({
      datasourceUrl: "postgresql://postgres:postgres@127.0.0.1:1/postgres",
    }),
  };
});
vi.mock("@langfuse/shared/src/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@langfuse/shared/src/server")>()),
  // Without Redis, prompt and model lookups go straight to Postgres.
  redis: null,
  recordIncrement: vi.fn(),
}));

afterAll(() => prisma.$disconnect());
afterEach(() => vi.clearAllMocks());

const projectId = "event-record-failure";
const traceId = "a".repeat(32);
const promptLookup = { promptName: "prompt", promptVersion: 1 };
const noEvalWrites = (): EvalWrites => {
  throw new Error("no evaluation rules are configured");
};

describe("OTel event record failures, TypeScript path", () => {
  const ingestionService = new IngestionService(
    null as never,
    prisma,
    null as never,
    null as never,
  );

  let written: string[] = [];
  afterEach(() => {
    written = [];
  });

  async function process(events: Record<string, unknown>[]) {
    await processOtelEvents({
      processor: {} as OtelIngestionProcessor,
      resourceSpans: [],
      eventInputs: events.map((event, index) => ({
        projectId,
        traceId,
        spanId: `span-${index}`,
        startTimeISO: "2026-12-03T10:00:00.000Z",
        endTimeISO: "2026-12-03T10:00:01.000Z",
        metadata: {},
        ...event,
      })),
      ingestionService: {
        createEventRecord: (...args) =>
          ingestionService.createEventRecord(...args),
        writeEventRecord: async (record) => {
          written.push(record.span_id);
          return record;
        },
      },
      evalWrites: noEvalWrites,
      projectId,
      fileKey: "event-record-failure.json",
      shouldWriteToEventsTable: true,
    });
  }

  it("fails the batch, writing nothing, when a lookup cannot reach Postgres", async () => {
    await expect(process([{}, promptLookup])).rejects.toBeInstanceOf(
      Prisma.PrismaClientInitializationError,
    );
    expect(written).toEqual([]);
    expect(recordIncrement).not.toHaveBeenCalledWith(
      "langfuse.ingestion.otel.dropped_event",
      expect.anything(),
      expect.anything(),
    );
  });

  it("drops and counts only an event whose own data fails", async () => {
    await process([{}, { endTimeISO: "not a date" }]);
    expect(written).toEqual(["span-0"]);
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.ingestion.otel.dropped_event",
      1,
      { implementation: "ts", error_type: "RangeError" },
    );
  });
});

describe("OTel event record failures, Rust path", () => {
  it("fails the batch, writing nothing, when a lookup cannot reach Postgres", async () => {
    const spans = [
      { traceId, spanId: "1".padStart(16, "0"), name: "plain" },
      {
        traceId,
        spanId: "2".padStart(16, "0"),
        name: "generation-with-prompt",
        attributes: [
          {
            key: "langfuse.observation.type",
            value: { stringValue: "generation" },
          },
          {
            key: "langfuse.observation.prompt.name",
            value: { stringValue: promptLookup.promptName },
          },
          {
            key: "langfuse.observation.prompt.version",
            value: { intValue: String(promptLookup.promptVersion) },
          },
        ],
      },
    ];
    const batch = await prepareOtelJson(
      Buffer.from(JSON.stringify([{ scopeSpans: [{ spans }] }])),
      false,
    );
    const writeEvent = vi.fn();
    try {
      await expect(
        processRustOtelEvents({
          batch,
          context: {
            projectId,
            fileKey: "event-record-failure.json",
            now: "2026-12-03T10:00:00.000Z",
            ingestionApiKey: "",
            ingestionSdkName: "test",
            ingestionSdkVersion: "test",
            isLangfuseInternal: false,
          },
          writes: {
            uploadMedia: vi.fn(),
            linkMedia: vi.fn(),
            evalWrites: noEvalWrites,
            writeEvent,
          },
        }),
      ).rejects.toBeInstanceOf(Prisma.PrismaClientInitializationError);
      expect(writeEvent).not.toHaveBeenCalled();
    } finally {
      await batch.dispose();
    }
  });
});
