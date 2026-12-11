import { basicAuth, type ProjectKeys } from "../target.ts";
import { fetchWithRetry } from "../http.ts";

type AttrValue = string | number | boolean | string[];

/** One span with explicit timing. Ids are lowercase hex (32 / 16 chars). */
export interface SpanSpec {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startMs: number;
  endMs: number;
  attributes: Record<string, AttrValue | undefined>;
  /** Sets OTel status ERROR with this message. */
  error?: string;
}

export interface ScoreSpec {
  /** Stable id so re-seeding upserts instead of duplicating. */
  id: string;
  traceId: string;
  observationId?: string;
  name: string;
  value: number;
  comment?: string;
  /** Langfuse environment; should match the trace's `langfuse.environment`. */
  environment?: string;
  timestampMs: number;
}

export interface SeedCounts {
  traces: number;
  observations: number;
  scores: number;
  observationsByType: Record<string, number>;
}

export interface SeedPayload {
  spans: SpanSpec[];
  scores: ScoreSpec[];
  expected: SeedCounts;
  window: { fromMs: number; toMs: number };
}

type OtlpValue =
  | { stringValue: string }
  | { intValue: string }
  | { doubleValue: number }
  | { boolValue: boolean }
  | { arrayValue: { values: OtlpValue[] } };

function toOtlpValue(v: AttrValue): OtlpValue {
  if (typeof v === "string") return { stringValue: v };
  if (typeof v === "boolean") return { boolValue: v };
  if (typeof v === "number") {
    return Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v };
  }
  return { arrayValue: { values: v.map((s) => ({ stringValue: s })) } };
}

function msToNanos(ms: number): string {
  return (BigInt(Math.round(ms * 1000)) * 1000n).toString();
}

function toOtlpJson(spans: SpanSpec[], serviceName: string) {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            { key: "service.name", value: { stringValue: serviceName } },
          ],
        },
        scopeSpans: [
          {
            scope: { name: "mcp-bench-seed", version: "1" },
            spans: spans.map((s) => ({
              traceId: s.traceId,
              spanId: s.spanId,
              ...(s.parentSpanId ? { parentSpanId: s.parentSpanId } : {}),
              name: s.name,
              kind: 1,
              startTimeUnixNano: msToNanos(s.startMs),
              endTimeUnixNano: msToNanos(s.endMs),
              attributes: Object.entries(s.attributes)
                .filter((e): e is [string, AttrValue] => e[1] !== undefined)
                .map(([key, value]) => ({ key, value: toOtlpValue(value) })),
              status: s.error ? { code: 2, message: s.error } : { code: 0 },
            })),
          },
        ],
      },
    ],
  };
}

/**
 * Split spans into request bodies below `maxBytes`, keeping every trace in a
 * single batch so a partially failed seed never leaves half a trace.
 */
function batchSpans(spans: SpanSpec[], maxBytes = 3_000_000): SpanSpec[][] {
  const byTrace = new Map<string, SpanSpec[]>();
  for (const s of spans) {
    let list = byTrace.get(s.traceId);
    if (!list) byTrace.set(s.traceId, (list = []));
    list.push(s);
  }
  const batches: SpanSpec[][] = [];
  let current: SpanSpec[] = [];
  let size = 0;
  for (const group of byTrace.values()) {
    const groupSize = JSON.stringify(group).length;
    if (current.length > 0 && size + groupSize > maxBytes) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(...group);
    size += groupSize;
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

export async function sendSpans(opts: {
  baseUrl: string;
  keys: ProjectKeys;
  spans: SpanSpec[];
  serviceName: string;
  log: (msg: string) => void;
}): Promise<void> {
  const batches = batchSpans(opts.spans);
  let sent = 0;
  for (const [i, batch] of batches.entries()) {
    const res = await fetchWithRetry(
      `${opts.baseUrl}/api/public/otel/v1/traces`,
      {
        method: "POST",
        headers: {
          Authorization: basicAuth(opts.keys),
          "Content-Type": "application/json",
        },
        body: JSON.stringify(toOtlpJson(batch, opts.serviceName)),
      },
    );
    if (!res.ok) {
      throw new Error(
        `OTLP batch ${i + 1}/${batches.length} failed: ${res.status} ${await res.text()}`,
      );
    }
    sent += batch.length;
    opts.log(
      `  spans ${sent}/${opts.spans.length} (batch ${i + 1}/${batches.length})`,
    );
  }
}
