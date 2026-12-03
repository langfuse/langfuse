import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { shadowMismatchRule } from "@langfuse/native";
import { getMediaId, logger } from "@langfuse/shared/src/server";

export const SHADOW_VALUE_BYTES = 32 * 1024 * 1024;
const reference =
  /^@@@langfuseMedia:type=text\/plain\|id=([A-Za-z0-9_-]{22})\|source=field_size_limit@@@$/;
const bodies = new Map<string, Buffer | undefined>();
let retainedBytes = 0;
type Field = {
  fileKey: string;
  traceId: string;
  spanId: string;
  column: string;
};
const bodyKey = (
  { fileKey, traceId, spanId, column }: Field,
  side: "ts" | "rust",
  id: string,
) => JSON.stringify([fileKey, traceId, spanId, column, side, id]);

/** ClickHouse keeps only the reference. Keep sampled upload bytes briefly so the verifier can check the same field after both writers flush. */
export function rememberOverflowBody(
  field: Field,
  side: "ts" | "rust",
  id: string | undefined,
  value: string | Buffer | null | undefined,
): void {
  if (!id || value == null) return;
  const key = bodyKey(field, side, id);
  if (bodies.has(key)) {
    // A retry or duplicate span could have supplied different bytes under this ID.
    // Keep the warning when the stored row cannot identify which upload won.
    bodies.set(key, undefined);
    return;
  }
  if (bodies.size >= 64 || value.length > SHADOW_VALUE_BYTES / 2) return;
  // Matching uploads cannot produce a row difference. Retain one copy per ID.
  if (side === "rust" && bodies.has(bodyKey(field, "ts", id))) return;
  const size = Buffer.byteLength(value);
  if (
    size > SHADOW_VALUE_BYTES / 2 ||
    retainedBytes + size > SHADOW_VALUE_BYTES
  )
    return;
  bodies.set(key, typeof value === "string" ? Buffer.from(value) : value);
  retainedBytes += size;
  setTimeout(() => {
    bodies.delete(key);
    retainedBytes -= size;
  }, 120_000).unref();
}

export function overflowId(
  value: string | null | undefined,
): string | undefined {
  return value?.endsWith("|source=field_size_limit@@@")
    ? reference.exec(value)?.[1]
    : undefined;
}

/** Compare the stored values, or the original upload bytes when both values are content-addressed overflow references. */
export async function storedValueMismatchRule(
  ts: string,
  rust: string,
  bytesPerValue: number,
  row: Field,
): Promise<string | null> {
  const tsId = overflowId(ts);
  const rustId = tsId && overflowId(rust);
  if (!tsId || !rustId || row.column === "metadata_values")
    return shadowMismatchRule(ts, rust);

  const left = bodies.get(bodyKey(row, "ts", tsId));
  const right = bodies.get(bodyKey(row, "rust", rustId));
  const verified = (body: Buffer, id: string) =>
    isUtf8(body) &&
    getMediaId(createHash("sha256").update(body).digest("base64")) === id;
  const checked =
    left &&
    right &&
    left.length <= bytesPerValue &&
    right.length <= bytesPerValue &&
    verified(left, tsId) &&
    verified(right, rustId);
  const rule = checked
    ? await shadowMismatchRule(left.toString("utf8"), right.toString("utf8"))
    : null;
  if (!rule) {
    logger.info("OTEL shadow overflow comparison", {
      fileKey: row.fileKey,
      spanId: row.spanId,
      column: row.column,
      outcome: checked ? "unexplained_content" : "unverified",
      tsBytes: left?.length,
      rustBytes: right?.length,
    });
  }
  return rule;
}
