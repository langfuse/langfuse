import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StorageService } from "../services/StorageService";
import type { ExecutionIssue, Transcript } from "../transcript/types";
import storedV1 from "./fixtures/inputs-v1.json";
import { createEventUploadStorageService } from "../s3";
import {
  createTraceTranscriptStorage,
  serializeTraceTranscriptInputs,
  TRACE_TRANSCRIPT_MAX_CHARACTERS,
} from "./storage";

const storage = vi.hoisted(() => ({
  uploadFile: vi.fn<StorageService["uploadFile"]>(),
  download: vi.fn<StorageService["download"]>(),
}));
vi.mock("../s3", () => ({
  createEventUploadStorageService: vi.fn(() => storage),
}));
const mockedEnv = vi.hoisted(() => ({
  LANGFUSE_S3_EVENT_UPLOAD_BUCKET: "events",
  LANGFUSE_S3_EVENT_UPLOAD_PREFIX: "test/",
  LANGFUSE_S3_EVENT_KEY_MAX_SEGMENT_BYTES: 200,
  LANGFUSE_EVENTS_DISPATCH_MAX_TRANSCRIPT_CHARACTERS: 1_000_000,
}));
vi.mock("../../env", () => ({
  env: mockedEnv,
}));

const inputStorage = createTraceTranscriptStorage();

const reference = {
  projectId: "project",
  traceId: "trace",
  revision: "revision",
};

const traceContext = {
  sessionId: null,
  traceName: null,
  traceTimestamp: "2026-10-20T10:00:00.123Z",
  environment: "production",
};

beforeEach(() => {
  mockedEnv.LANGFUSE_EVENTS_DISPATCH_MAX_TRANSCRIPT_CHARACTERS = 1_000_000;
  storage.uploadFile.mockReset().mockResolvedValue(undefined);
  storage.download.mockReset().mockResolvedValue(JSON.stringify(storedV1));
});

describe("trace transcript storage", () => {
  it("initializes the provider lazily and reuses it across storage instances", async () => {
    vi.resetModules();
    vi.mocked(createEventUploadStorageService).mockClear();
    const { createTraceTranscriptStorage } = await import("./storage.js");
    const first = createTraceTranscriptStorage();
    const second = createTraceTranscriptStorage();
    expect(createEventUploadStorageService).not.toHaveBeenCalled();

    await first.get("stored.json");
    await second.put(reference, {
      transcript: null,
      executionIssues: [],
      traceContext,
    });

    expect(createEventUploadStorageService).toHaveBeenCalledExactlyOnceWith(
      "events",
      { s3RequestTimeoutMs: 10_000 },
    );
  });

  it.each([
    { sessionId: "session", traceName: "agent" },
    { sessionId: null, traceName: null },
  ])("round trips nested trace context with %j", async (nullableFields) => {
    const inputs = {
      transcript: transcript(),
      executionIssues: [executionIssue()],
      traceContext: {
        ...traceContext,
        ...nullableFields,
      },
    };
    const stored = await inputStorage.put(reference, inputs);
    if (stored.outcome !== "stored") throw new Error("expected stored");
    let json = "";
    for await (const chunk of storage.uploadFile.mock.calls[0][0].data)
      json += chunk;
    expect(JSON.parse(json)).toEqual({
      ...storedV1,
      executionIssues: [
        { ...executionIssue(), startTime: "2026-10-20T10:00:00.456Z" },
      ],
      traceContext: inputs.traceContext,
    });
    storage.download.mockResolvedValueOnce(json);
    expect(await inputStorage.get(stored.key)).toEqual(inputs);
  });

  it("reads the saved v1 format and writes it at the deterministic revision key", async () => {
    const value = transcript();
    const key =
      "test/events-dispatch/trace-transcript/ecb/project/trace/revision.json";
    // The saved fixture predates execution issues, which read as empty.
    expect(await inputStorage.get(key)).toEqual({
      transcript: value,
      executionIssues: [],
      traceContext,
    });
    expect(storage.download).toHaveBeenCalledWith(key);

    await expect(
      inputStorage.put(reference, {
        transcript: value,
        executionIssues: [],
        traceContext,
      }),
    ).resolves.toMatchObject({ outcome: "stored", key });
    const upload = storage.uploadFile.mock.calls[0][0];
    expect(upload).toMatchObject({
      fileName: key,
      fileType: "application/json",
    });
    expect(upload.data).toBeInstanceOf(Readable);
    let json = "";
    for await (const chunk of upload.data) json += chunk;
    expect(JSON.parse(json)).toEqual({ ...storedV1, executionIssues: [] });

    const storedKey = "stored-for-this-job.json";
    storage.download.mockResolvedValueOnce(
      JSON.stringify({ ...storedV1, executionIssues: [] }),
    );
    expect(await inputStorage.get(storedKey)).toEqual({
      transcript: value,
      executionIssues: [],
      traceContext,
    });
    expect(storage.download).toHaveBeenLastCalledWith(storedKey);
  });

  it("reads an explicitly stored null transcript", async () => {
    storage.download.mockResolvedValueOnce(
      JSON.stringify({ schemaVersion: 1, transcript: null, traceContext }),
    );
    expect(await inputStorage.get("stored.json")).toEqual({
      transcript: null,
      executionIssues: [],
      traceContext,
    });
  });

  it.each([1_000_000, 1_000_001])(
    "applies the limit to the complete envelope of length %i",
    async (size) => {
      const value = transcript("");
      const overhead = JSON.stringify({
        schemaVersion: 1,
        transcript: value,
        executionIssues: [],
        traceContext,
      }).length;
      value.threads[0].currentTurn.messages[0].parts = [
        { type: "text", text: "x".repeat(size - overhead) },
      ];
      expect(
        await inputStorage.put(reference, {
          transcript: value,
          executionIssues: [],
          traceContext,
        }),
      ).toEqual(
        size > 1_000_000
          ? { outcome: "too_large", jsonLength: size }
          : {
              outcome: "stored",
              jsonLength: size,
              key: "test/events-dispatch/trace-transcript/ecb/project/trace/revision.json",
            },
      );
      expect(storage.uploadFile).toHaveBeenCalledTimes(
        size > 1_000_000 ? 0 : 1,
      );
    },
  );

  it("stores root I/O whole and drops it, not the transcript, when the envelope would be too large", async () => {
    const root = {
      observationId: "root",
      name: "agent",
      input: { question: "When does order 42 ship?" },
      output: { answer: "Monday" },
    };
    const kept = await inputStorage.put(reference, {
      transcript: transcript(),
      executionIssues: [],
      traceContext,
      root,
    });
    expect(kept).not.toHaveProperty("rootDropped");
    const uploaded = storage.uploadFile.mock.calls[0][0].data as Readable;
    const json = (await uploaded.toArray()).join("");
    storage.download.mockResolvedValue(json);
    expect((await inputStorage.get("key")).root).toEqual(root);

    mockedEnv.LANGFUSE_EVENTS_DISPATCH_MAX_TRANSCRIPT_CHARACTERS =
      json.length - 1;
    const dropped = await inputStorage.put(reference, {
      transcript: transcript(),
      executionIssues: [],
      traceContext,
      root,
    });
    expect(dropped).toMatchObject({ outcome: "stored", rootDropped: true });
    const withoutRoot = (
      await (storage.uploadFile.mock.calls[1][0].data as Readable).toArray()
    ).join("");
    expect(JSON.parse(withoutRoot)).not.toHaveProperty("root");
  });

  it("reports the stored envelope length and flags the limit for reuse off the storage path", () => {
    const value = transcript("");
    const overhead = serializeTraceTranscriptInputs({
      transcript: value,
      executionIssues: [],
      traceContext,
    }).jsonLength;
    const fill = (length: number) => {
      value.threads[0].currentTurn.messages[0].parts = [
        { type: "text", text: "x".repeat(length - overhead) },
      ];
      return serializeTraceTranscriptInputs({
        transcript: value,
        executionIssues: [],
        traceContext,
      });
    };

    expect(fill(TRACE_TRANSCRIPT_MAX_CHARACTERS)).toMatchObject({
      jsonLength: TRACE_TRANSCRIPT_MAX_CHARACTERS,
      tooLarge: false,
    });
    expect(fill(TRACE_TRANSCRIPT_MAX_CHARACTERS + 1)).toMatchObject({
      jsonLength: TRACE_TRANSCRIPT_MAX_CHARACTERS + 1,
      tooLarge: true,
    });
  });

  it("respects LANGFUSE_EVENTS_DISPATCH_MAX_TRANSCRIPT_CHARACTERS when serializing and storing", async () => {
    const value = transcript("");
    const overhead = serializeTraceTranscriptInputs({
      transcript: value,
      executionIssues: [],
      traceContext,
    }).jsonLength;
    const configuredLimit = overhead + 20;
    mockedEnv.LANGFUSE_EVENTS_DISPATCH_MAX_TRANSCRIPT_CHARACTERS =
      configuredLimit;

    value.threads[0].currentTurn.messages[0].parts = [
      { type: "text", text: "x".repeat(20) },
    ];
    expect(
      await inputStorage.put(reference, {
        transcript: value,
        executionIssues: [],
        traceContext,
      }),
    ).toMatchObject({ outcome: "stored", jsonLength: configuredLimit });

    value.threads[0].currentTurn.messages[0].parts = [
      { type: "text", text: "x".repeat(21) },
    ];
    expect(
      await inputStorage.put(reference, {
        transcript: value,
        executionIssues: [],
        traceContext,
      }),
    ).toEqual({ outcome: "too_large", jsonLength: configuredLimit + 1 });
    expect(storage.uploadFile).toHaveBeenCalledTimes(1);

    mockedEnv.LANGFUSE_EVENTS_DISPATCH_MAX_TRANSCRIPT_CHARACTERS =
      1_000_000 + 100;
    value.threads[0].currentTurn.messages[0].parts = [
      { type: "text", text: "x".repeat(1_000_000 + 1 - overhead) },
    ];
    expect(
      serializeTraceTranscriptInputs({
        transcript: value,
        executionIssues: [],
        traceContext,
      }),
    ).toMatchObject({
      jsonLength: 1_000_001,
      tooLarge: false,
    });
  });

  it("propagates upload and download failures", async () => {
    storage.download.mockRejectedValueOnce(new Error("NoSuchKey"));
    await expect(inputStorage.get("missing.json")).rejects.toThrow("NoSuchKey");
    storage.uploadFile.mockRejectedValueOnce(new Error("SlowDown"));
    await expect(
      inputStorage.put(reference, {
        transcript: null,
        executionIssues: [],
        traceContext,
      }),
    ).rejects.toThrow("SlowDown");
  });

  it.each([
    ["invalid JSON", "{"],
    ["missing trace context", '{"schemaVersion":1,"transcript":null}'],
    [
      "unsupported version",
      JSON.stringify({ schemaVersion: 2, transcript: null, traceContext }),
    ],
    [
      "invalid transcript",
      JSON.stringify({
        schemaVersion: 1,
        transcript: { threads: "bad" },
        traceContext,
      }),
    ],
    [
      "invalid execution issue",
      JSON.stringify({
        schemaVersion: 1,
        transcript: null,
        executionIssues: [{ ...executionIssue(), level: "DEFAULT" }],
        traceContext,
      }),
    ],
    ...["sessionId", "traceName", "environment", "traceTimestamp"].map(
      (field) => [
        `missing trace context ${field}`,
        JSON.stringify({
          schemaVersion: 1,
          transcript: null,
          traceContext: Object.fromEntries(
            Object.entries(traceContext).filter(([key]) => key !== field),
          ),
        }),
      ],
    ),
    [
      "invalid trace timestamp",
      JSON.stringify({
        schemaVersion: 1,
        transcript: null,
        traceContext: { ...traceContext, traceTimestamp: "not a date" },
      }),
    ],
  ])("rejects %s", async (_label, json) => {
    storage.download.mockResolvedValueOnce(json);
    await expect(inputStorage.get("stored.json")).rejects.toThrow();
  });
});

function transcript(text = "Hello 🌍"): Transcript {
  return {
    threads: [
      {
        conversationHistory: [],
        currentTurn: {
          nestingLevel: 0,
          observations: [{ id: "span", traceId: "trace" }],
          messages: [
            {
              role: "assistant",
              source: "output",
              parts: [{ type: "text", text }],
              observationId: "span",
              traceId: "trace",
              startTime: new Date("2026-10-20T10:00:00.123Z"),
              endTime: null,
            },
          ],
        },
      },
    ],
  };
}

function executionIssue(): ExecutionIssue {
  return {
    observationId: "tool",
    traceId: "trace",
    type: "TOOL",
    name: "search",
    level: "ERROR",
    statusMessage: "Request timed out",
    startTime: new Date("2026-10-20T10:00:00.456Z"),
  };
}
