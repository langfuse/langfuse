import { isUtf8 } from "node:buffer";
import { createHash } from "node:crypto";
import { shadowMismatchRule } from "@langfuse/native";
import { getMediaId, logger } from "@langfuse/shared/src/server";

export const SHADOW_VALUE_BYTES = 32 * 1024 * 1024;
const reference =
  /^@@@langfuseMedia:type=text\/plain\|id=([A-Za-z0-9_-]{22})\|source=field_size_limit@@@$/;
const bodies = new Map<string, { body: Buffer; timer: NodeJS.Timeout }>();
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
  if (side === "rust") {
    // Both rows point to the same attachment. Free this slot for a differing pair.
    const tsKey = bodyKey(field, "ts", id);
    const match = bodies.get(tsKey);
    if (match) {
      clearTimeout(match.timer);
      bodies.delete(tsKey);
      retainedBytes -= match.body.length;
      return;
    }
  }
  const key = bodyKey(field, side, id);
  if (
    bodies.has(key) ||
    bodies.size >= 64 ||
    value.length > SHADOW_VALUE_BYTES / 2
  )
    return;
  const size = Buffer.byteLength(value);
  if (
    size > SHADOW_VALUE_BYTES / 2 ||
    retainedBytes + size > SHADOW_VALUE_BYTES
  )
    return;
  const body = typeof value === "string" ? Buffer.from(value) : value;
  retainedBytes += size;
  const timer = setTimeout(() => {
    bodies.delete(key);
    retainedBytes -= size;
  }, 120_000).unref();
  bodies.set(key, { body, timer });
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
  row: Field,
): Promise<string | null> {
  const tsId = overflowId(ts);
  const rustId = tsId && overflowId(rust);
  if (!tsId || !rustId || row.column === "metadata_values")
    return shadowMismatchRule(ts, rust);

  const left = bodies.get(bodyKey(row, "ts", tsId))?.body;
  const right = bodies.get(bodyKey(row, "rust", rustId))?.body;
  const verified = (body: Buffer, id: string) =>
    isUtf8(body) &&
    getMediaId(createHash("sha256").update(body).digest("base64")) === id;
  const checked =
    left && right && verified(left, tsId) && verified(right, rustId);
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
