// Fails a raw `exec()` Parquet stream when ClickHouse appends a mid-stream
// exception after HTTP 200, so an export never commits a truncated file.
// Matches the marker plus the unguessable per-query tag (ClickHouse >= 25.11;
// off before), since user strings in Parquet stats can contain the marker.

import { type Readable, Transform } from "stream";
import { extractErrorAtTheEndOfChunk } from "@clickhouse/client";

// Literal prefix of the error trailer; the per-query tag is appended at runtime.
/** @internal */
export const EXCEPTION_TRAILER_MARKER = Buffer.from("\r\n__exception__\r\n");

// Bytes kept from the end of a body: more than a trailer, message included.
const TRAILER_SEARCH_BYTES = 64 * 1024;

export interface ClickhouseExecExceptionTagTransformOptions {
  // `x-clickhouse-exception-tag` response header; undefined pre-25.11 → detection off.
  exceptionTag: string | undefined;
  // Lets the caller classify the error (e.g. ClickHouseResourceError). Identity
  // by default, keeping this module free of server-only imports and unit-testable.
  wrapError?: (error: Error) => Error;
}

/**
 * Passes `exec()` bytes through until the exception trailer appears, then errors
 * the stream (aborting any downstream upload before commit). Withholds the last
 * (scanMarker length - 1) bytes between chunks to catch a marker split across a
 * boundary, flushing them on clean end. Memory is bounded — the stream is never
 * fully buffered.
 */
export class ClickhouseExecExceptionTagTransform extends Transform {
  private readonly exceptionTag: string | undefined;
  private readonly wrapError: (error: Error) => Error;
  // Full opening sequence we scan for: `\r\n__exception__\r\n` + the per-query tag.
  private readonly scanMarker: Buffer;
  // Bytes withheld between chunks so a scanMarker straddling a boundary is caught.
  private readonly markerStraddleBytes: number;
  // Tail of the previous chunk withheld to catch a marker spanning the boundary.
  private pendingTail: Buffer = Buffer.alloc(0);
  // Non-null once past the marker: downstream output stops and the trailer
  // accumulates here for the final extractErrorAtTheEndOfChunk call.
  private trailerBuffer: Buffer | null = null;

  constructor(options: ClickhouseExecExceptionTagTransformOptions) {
    super();
    this.exceptionTag = options.exceptionTag;
    this.wrapError = options.wrapError ?? ((error) => error);
    this.scanMarker =
      options.exceptionTag !== undefined
        ? trailerOpening(options.exceptionTag)
        : EXCEPTION_TRAILER_MARKER;
    this.markerStraddleBytes = this.scanMarker.length - 1;
  }

  _transform(
    chunk: Buffer,
    _encoding: BufferEncoding,
    callback: (error?: Error | null, data?: Buffer) => void,
  ): void {
    // Detection off (pre-25.11): pure passthrough.
    if (this.exceptionTag === undefined) {
      callback(null, chunk);
      return;
    }

    // Past the marker: accumulate the trailer, emit nothing.
    if (this.trailerBuffer !== null) {
      this.trailerBuffer = Buffer.concat([this.trailerBuffer, chunk]);
      callback();
      return;
    }

    const buf =
      this.pendingTail.length > 0
        ? Buffer.concat([this.pendingTail, chunk])
        : chunk;
    const trailerStart = buf.indexOf(this.scanMarker);

    if (trailerStart !== -1) {
      // Bytes before the marker are clean file data; the rest is the trailer.
      if (trailerStart > 0) this.push(buf.subarray(0, trailerStart));
      this.trailerBuffer = Buffer.from(buf.subarray(trailerStart));
      callback();
      return;
    }

    // No marker: emit everything but the tail that could start a split marker.
    const keepFrom = buf.length - this.markerStraddleBytes;
    if (keepFrom > 0) {
      this.push(buf.subarray(0, keepFrom));
      this.pendingTail = Buffer.from(buf.subarray(keepFrom));
    } else {
      this.pendingTail = Buffer.from(buf);
    }
    callback();
  }

  _flush(callback: (error?: Error | null, data?: Buffer) => void): void {
    if (this.trailerBuffer !== null) {
      // The marker was seen, so this is a real failure — never finish cleanly.
      const error =
        parseCompleteTrailer(this.trailerBuffer, this.exceptionTag as string) ??
        new Error(
          "ClickHouse mid-stream failure: exception trailer detected but could not be parsed",
        );
      callback(this.wrapError(error));
      return;
    }
    // No error: flush the withheld tail so clean data is complete.
    if (this.pendingTail.length > 0) this.push(this.pendingTail);
    callback();
  }
}

/**
 * Keeps the last bytes of an `exec()` body. ClickHouse drops the connection
 * right after its exception trailer, so the body errors before the Transform
 * reaches `_flush`; call the returned function from the body's `error` handler
 * to get the server's error, or undefined when no complete trailer arrived.
 */
export function trackExceptionTrailer(
  body: Readable,
  exceptionTag: string | undefined,
): () => Error | undefined {
  if (exceptionTag === undefined) return () => undefined;

  const recentChunks: Buffer[] = [];
  let recentBytes = 0;
  const keep = (chunk: Buffer) => {
    recentChunks.push(chunk);
    recentBytes += chunk.length;
    while (recentBytes - recentChunks[0].length >= TRAILER_SEARCH_BYTES) {
      recentBytes -= recentChunks.shift()!.length;
    }
  };
  body.on("data", keep);

  return () => {
    body.off("data", keep);
    // A slow consumer leaves the last bytes unread in the body's buffer.
    for (let chunk = body.read(); chunk !== null; chunk = body.read()) {
      keep(chunk);
    }
    const tail = Buffer.concat(recentChunks);
    const trailerStart = tail.indexOf(trailerOpening(exceptionTag));
    if (trailerStart === -1) return undefined;
    return parseCompleteTrailer(tail.subarray(trailerStart), exceptionTag);
  };
}

function trailerOpening(exceptionTag: string): Buffer {
  return Buffer.concat([
    EXCEPTION_TRAILER_MARKER,
    Buffer.from(exceptionTag, "utf-8"),
  ]);
}

/**
 * The error in `trailer` (from its opening marker on), or undefined when it was
 * cut off: the client's parser never returns on some truncated trailers.
 */
function parseCompleteTrailer(
  trailer: Buffer,
  exceptionTag: string,
): Error | undefined {
  const closing = Buffer.from(` ${exceptionTag}\r\n__exception__\r\n`, "utf-8");
  if (!trailer.subarray(-closing.length).equals(closing)) return undefined;
  return extractErrorAtTheEndOfChunk(trailer, exceptionTag);
}
