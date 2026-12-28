import { describe, expect, it } from "vitest";
import { Readable, pipeline } from "stream";
import { promisify } from "util";
import {
  ClickhouseExecExceptionTagTransform,
  EXCEPTION_TRAILER_MARKER,
  trackExceptionTrailer,
} from "./clickhouseExecExceptionTag";

const pipelineAsync = promisify(pipeline);

// Build a ClickHouse >= 25.11 end-of-stream exception trailer for a given tag
// and single-line message:
//   `\r\n__exception__\r\n<tag>\r\n<message>\n<len> <tag>\r\n__exception__\r\n`
// where <len> is the byte length of `<message>\n`.
function buildExceptionTrailer(tag: string, message: string): Buffer {
  const messageWithNewline = message + "\n";
  const len = Buffer.byteLength(messageWithNewline, "utf-8");
  return Buffer.concat([
    Buffer.from(`\r\n__exception__\r\n${tag}\r\n`, "utf-8"),
    Buffer.from(messageWithNewline, "utf-8"),
    Buffer.from(`${len} ${tag}\r\n__exception__\r\n`, "utf-8"),
  ]);
}

async function collect(
  chunks: Buffer[],
  options: ConstructorParameters<typeof ClickhouseExecExceptionTagTransform>[0],
): Promise<Buffer> {
  const transform = new ClickhouseExecExceptionTagTransform(options);
  const out: Buffer[] = [];
  transform.on("data", (c: Buffer) => out.push(c));
  await pipelineAsync(Readable.from(chunks), transform);
  return Buffer.concat(out);
}

describe("ClickhouseExecExceptionTagTransform", () => {
  const TAG = "FOOBAR";

  it("passes clean binary data through unchanged when no marker is present", async () => {
    const data = Buffer.from([0x50, 0x41, 0x52, 0x31, 0x00, 0xff, 0x0d, 0x0a]); // includes a stray \r\n
    const result = await collect([data], { exceptionTag: TAG });
    expect(result.equals(data)).toBe(true);
  });

  it("passes data through unchanged when detection is disabled (no exception tag)", async () => {
    // A chunk that happens to contain the marker bytes must NOT be treated as an
    // error when the tag header is absent (CH < 25.11): pure passthrough.
    const data = Buffer.concat([
      Buffer.from("real-parquet-bytes"),
      EXCEPTION_TRAILER_MARKER,
      Buffer.from("more"),
    ]);
    const result = await collect([data], { exceptionTag: undefined });
    expect(result.equals(data)).toBe(true);
  });

  it("passes through the bare marker when NOT followed by the tag (adversarial footer bytes)", async () => {
    // A Parquet footer min/max stat is uncompressed and can carry a raw user
    // string starting with the literal 17-byte marker. Scanning for marker+tag
    // (not the bare marker) means such input must pass through, not false-
    // positive into a per-window export DoS. The per-query tag is unguessable.
    const data = Buffer.concat([
      Buffer.from("PAR1...row-group..."),
      EXCEPTION_TRAILER_MARKER,
      Buffer.from("attacker-suffix-not-the-real-tag"),
      Buffer.from("...footer...PAR1"),
    ]);
    const result = await collect([data], { exceptionTag: "server-random-tag" });
    expect(result.equals(data)).toBe(true);
  });

  it("errors the stream with the parsed message when the trailer is present", async () => {
    const message = "Code: 241. DB::Exception: Memory limit exceeded";
    const chunk = Buffer.concat([
      Buffer.from("clean-data-before-error"),
      buildExceptionTrailer(TAG, message),
    ]);
    await expect(collect([chunk], { exceptionTag: TAG })).rejects.toThrow(
      /Memory limit exceeded/,
    );
  });

  it("does not emit the trailer bytes downstream, only the clean prefix", async () => {
    const prefix = Buffer.from("PAR1-clean-leading-bytes-PAR1");
    const chunk = Buffer.concat([
      prefix,
      buildExceptionTrailer(TAG, "Code: 159. DB::Exception: Timeout exceeded"),
    ]);

    const transform = new ClickhouseExecExceptionTagTransform({
      exceptionTag: TAG,
    });
    const out: Buffer[] = [];
    transform.on("data", (c: Buffer) => out.push(c));
    await expect(
      pipelineAsync(Readable.from([chunk]), transform),
    ).rejects.toThrow();
    // Whatever was emitted before the error must be a prefix of the clean data,
    // and must never include the marker.
    const emitted = Buffer.concat(out);
    expect(emitted.length).toBeLessThanOrEqual(prefix.length);
    expect(prefix.subarray(0, emitted.length).equals(emitted)).toBe(true);
    expect(emitted.indexOf(EXCEPTION_TRAILER_MARKER)).toBe(-1);
  });

  it("detects a marker split across chunk boundaries (1-byte chunks)", async () => {
    const full = Buffer.concat([
      Buffer.from("leading"),
      buildExceptionTrailer(TAG, "Code: 241. DB::Exception: boundary split"),
    ]);
    const singleBytes = Array.from(full).map((b) => Buffer.from([b]));
    await expect(collect(singleBytes, { exceptionTag: TAG })).rejects.toThrow(
      /boundary split/,
    );
  });

  it("preserves trailing data that resembles the marker prefix but is clean", async () => {
    // Stream ends with the first 16 bytes of the marker but never completes it —
    // must be flushed intact, not swallowed.
    const partialMarker = EXCEPTION_TRAILER_MARKER.subarray(
      0,
      EXCEPTION_TRAILER_MARKER.length - 1,
    );
    const data = Buffer.concat([Buffer.from("body"), partialMarker]);
    const result = await collect([data], { exceptionTag: TAG });
    expect(result.equals(data)).toBe(true);
  });

  it("applies wrapError to the emitted error", async () => {
    class WrappedError extends Error {}
    const chunk = buildExceptionTrailer(
      TAG,
      "Code: 241. DB::Exception: wrap me",
    );
    await expect(
      collect([chunk], {
        exceptionTag: TAG,
        wrapError: (e) => new WrappedError(e.message),
      }),
    ).rejects.toBeInstanceOf(WrappedError);
  });

  it("errors with a generic message when the trailer is cut off", async () => {
    const cutOff = Buffer.concat([
      Buffer.from("leading"),
      EXCEPTION_TRAILER_MARKER,
      Buffer.from(`${TAG}\nb`),
    ]);
    await expect(collect([cutOff], { exceptionTag: TAG })).rejects.toThrow(
      /could not be parsed/,
    );
  });
});

describe("trackExceptionTrailer", () => {
  const TAG = "FOOBAR";

  // A body that received `chunks`, left them unread, then lost its connection.
  const droppedBody = (chunks: Buffer[]) => {
    const body = new Readable({ read() {} });
    body.on("error", () => {});
    const serverError = trackExceptionTrailer(body, TAG);
    for (const chunk of chunks) body.push(chunk);
    body.destroy(new Error("aborted"));
    return serverError;
  };

  it("returns the server's error from a trailer left unread in the body", () => {
    const serverError = droppedBody([
      Buffer.from("rows"),
      buildExceptionTrailer(TAG, "Code: 159. DB::Exception: Timeout exceeded"),
    ]);
    expect(serverError()?.message).toMatch(/Timeout exceeded/);
  });

  it("returns undefined for a cut-off trailer", () => {
    // Two bytes past the tag, where the client's parser never returns.
    const serverError = droppedBody([
      Buffer.concat([
        Buffer.from("rows"),
        EXCEPTION_TRAILER_MARKER,
        Buffer.from(`${TAG}\nb`),
      ]),
    ]);
    expect(serverError()).toBeUndefined();
  });

  it("returns undefined without an exception tag", () => {
    const body = new Readable({ read() {} });
    const serverError = trackExceptionTrailer(body, undefined);
    body.push(buildExceptionTrailer(TAG, "Code: 159. DB::Exception: x"));
    expect(serverError()).toBeUndefined();
  });
});
