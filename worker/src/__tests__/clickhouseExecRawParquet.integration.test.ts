import { describe, it, expect } from "vitest";
import { Writable } from "stream";
import { pipeline } from "stream/promises";
import {
  queryClickhouseExecRaw,
  BLOB_EXPORT_PARQUET_CLICKHOUSE_SETTINGS,
} from "@langfuse/shared/src/server";

// Integration tests for the FORMAT Parquet exec path against a live ClickHouse.
// Lives in worker (not shared) because the shared test job runs without a
// ClickHouse service — these need a real server. Validates valid Parquet bytes
// on success and a hard error (not a silent/truncated success) on failure.
// Mid-stream exception-tag parsing is unit-tested separately in shared
// (clickhouseExecExceptionTag.test.ts).

const PARQUET_MAGIC = Buffer.from("PAR1");

async function collect(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

describe("queryClickhouseExecRaw — FORMAT Parquet", () => {
  it("streams valid Parquet bytes (PAR1 magic at both ends)", async () => {
    const { stream } = await queryClickhouseExecRaw({
      query: "SELECT number AS n FROM numbers(1000)",
      format: "Parquet",
      clickhouseSettings: BLOB_EXPORT_PARQUET_CLICKHOUSE_SETTINGS,
    });

    const buffer = await collect(stream);

    expect(buffer.length).toBeGreaterThan(8);
    expect(buffer.subarray(0, 4).equals(PARQUET_MAGIC)).toBe(true);
    expect(buffer.subarray(buffer.length - 4).equals(PARQUET_MAGIC)).toBe(true);
  });

  it("surfaces a failing query as an error instead of a silent/truncated success", async () => {
    // A query that throwIf-fails must never yield a clean stream. The error
    // surfaces either as a pre-200 exec() rejection or, once 200 has been sent,
    // via the end-of-stream exception-tag trailer the Transform scans for (CH
    // >= 25.11). Both are acceptable — the invariant is that the failure is
    // never swallowed. (Trailer parsing is unit-tested with synthetic chunks in
    // shared's clickhouseExecExceptionTag.test.ts.)
    const run = async () => {
      const { stream } = await queryClickhouseExecRaw({
        query:
          "SELECT throwIf(number = 5000, 'mid-stream boom') AS n FROM numbers(100000)",
        format: "Parquet",
        clickhouseSettings: {
          ...BLOB_EXPORT_PARQUET_CLICKHOUSE_SETTINGS,
          output_format_parquet_row_group_size: "256",
        },
      });
      return collect(stream);
    };

    await expect(run()).rejects.toThrow(/boom/);
  });
});

describe("queryClickhouseExecRaw — server kill mid-stream", () => {
  // Rows stream until the server kills the query at max_execution_time, sends
  // its exception trailer (ClickHouse >= 25.11) and drops the connection.
  const killedQuery = (query: string) =>
    queryClickhouseExecRaw({
      query,
      format: "JSONEachRow",
      clickhouseSettings: {
        max_execution_time: 1,
        timeout_before_checking_execution_speed: 0,
        max_block_size: "1000",
      },
    });

  const serverTimeout = {
    name: "ClickHouseResourceError",
    message: expect.stringMatching(/Timeout exceeded: elapsed/),
  };

  it("rejects with the server's timeout error, not the dropped connection", async () => {
    const run = async () =>
      collect(
        (
          await killedQuery(
            "SELECT number FROM system.numbers WHERE sleepEachRow(0.0005) = 0",
          )
        ).stream,
      );

    await expect(run()).rejects.toMatchObject(serverTimeout);
  });

  it("rejects with the server's timeout error when the consumer falls behind", async () => {
    // The sink stalls past the kill, then reads slowly, so the trailer is still
    // unread in the response buffer when the connection drops. The query is
    // throttled so the data sent before the kill stays small.
    let isFirstChunk = true;
    const slowSink = new Writable({
      write(_chunk, _encoding, callback) {
        // 1.5 s on the first chunk outlasts the 1 s kill; 5 ms per chunk after.
        setTimeout(callback, isFirstChunk ? 1500 : 5);
        isFirstChunk = false;
      },
    });
    const run = async () =>
      pipeline(
        (
          await killedQuery(
            "SELECT number, repeat('x', 200) AS s FROM system.numbers WHERE sleepEachRow(0.0005) = 0",
          )
        ).stream,
        slowSink,
      );

    await expect(run()).rejects.toMatchObject(serverTimeout);
  });
});
