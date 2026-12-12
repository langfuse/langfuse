/**
 * Minimal OTLP ExportLogs/Metrics/Traces protobuf encoder for portal testConnection.
 * Must stay aligned with worker `exportScoreOtlp.ts` (http/protobuf path).
 *
 * ScopeLogs.log_records = field 2 (NOT 1). Field 1 is InstrumentationScope;
 * encoding a LogRecord there yields: proto: wrong wireType = 1 for field Name.
 */

/** Keep in sync with worker otlpExportContract.OTLP_EXPORTER_SCOPE */
export const OTLP_EXPORTER_SCOPE = "langfuse.otlp_exporter";

function encodeVarint(value: number | bigint): Uint8Array {
  let n = BigInt(value);
  const out: number[] = [];
  while (n >= 0x80n) {
    out.push(Number(n & 0x7fn) | 0x80);
    n >>= 7n;
  }
  out.push(Number(n));
  return Uint8Array.from(out);
}

function encodeKey(field: number, wire: number): Uint8Array {
  return encodeVarint((field << 3) | wire);
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function encodeDelimited(field: number, payload: Uint8Array): Uint8Array {
  return concatBytes(
    encodeKey(field, 2),
    encodeVarint(payload.length),
    payload,
  );
}

function encodeString(field: number, value: string): Uint8Array {
  return encodeDelimited(field, new TextEncoder().encode(value));
}

function encodeDouble(field: number, value: number): Uint8Array {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, value, true);
  return concatBytes(encodeKey(field, 1), new Uint8Array(buf));
}

function encodeFixed64(field: number, value: bigint): Uint8Array {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setBigUint64(0, value, true);
  return concatBytes(encodeKey(field, 1), new Uint8Array(buf));
}

function encodeBool(field: number, value: boolean): Uint8Array {
  return concatBytes(encodeKey(field, 0), encodeVarint(value ? 1 : 0));
}

function encodeAttr(key: string, value: string | number): Uint8Array {
  const keyPart = encodeString(1, key);
  const anyPart =
    typeof value === "number"
      ? encodeDouble(4, value)
      : encodeString(1, value);
  return concatBytes(keyPart, encodeDelimited(2, anyPart));
}

function encodeAttrs(attrs: Array<[string, string | number]>): Uint8Array {
  return concatBytes(
    ...attrs.map((a) => encodeDelimited(1, encodeAttr(a[0], a[1]))),
  );
}

function encodeHexId(field: number, hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "");
  if (!clean || clean.length % 2 !== 0) return new Uint8Array(0);
  const bytes = new Uint8Array(clean.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return encodeDelimited(field, bytes);
}

export type OtlpLogSpec = {
  body: string;
  attrs: Array<[string, string | number]>;
  traceId?: string;
  spanId?: string;
};

function encodeLogRecordProto(opts: OtlpLogSpec): Uint8Array {
  const now = BigInt(Date.now()) * 1_000_000n;
  const attrs = concatBytes(
    ...opts.attrs.map((a) => encodeDelimited(6, encodeAttr(a[0], a[1]))),
  );
  return concatBytes(
    encodeFixed64(1, now),
    encodeString(3, "INFO"),
    encodeDelimited(5, encodeString(1, opts.body)),
    attrs,
    encodeHexId(9, opts.traceId ?? ""),
    encodeHexId(10, opts.spanId ?? ""),
  );
}

/** ExportLogsServiceRequest (protobuf). */
export function encodeResourceLogsProto(
  logOpts: OtlpLogSpec[],
  serviceName = "langfuse-web",
): Uint8Array {
  const resource = encodeDelimited(
    1,
    encodeAttrs([["service.name", serviceName]]),
  );
  // ScopeLogs: scope=1, log_records=2
  const records = concatBytes(
    ...logOpts.map((o) => encodeDelimited(2, encodeLogRecordProto(o))),
  );
  const scope = encodeDelimited(1, encodeString(1, OTLP_EXPORTER_SCOPE));
  const scopeLogs = encodeDelimited(2, concatBytes(scope, records));
  return encodeDelimited(1, concatBytes(resource, scopeLogs));
}

/** ExportMetricsServiceRequest with a monotonic Sum (protobuf). */
export function encodeEvalCountMetricProto(
  name: string,
  count: number,
  kindAttr: string,
  serviceName = "langfuse-web",
): Uint8Array {
  const now = BigInt(Date.now()) * 1_000_000n;
  const start = now - 1_000_000n;
  const dpAttrs = encodeDelimited(7, encodeAttr("kind", kindAttr));
  // DELTA (1), not CUMULATIVE: each probe is one event, not a running total.
  const dp = concatBytes(
    dpAttrs,
    encodeFixed64(2, start),
    encodeFixed64(3, now),
    encodeDouble(4, count),
  );
  const sum = concatBytes(
    encodeDelimited(1, dp),
    concatBytes(encodeKey(2, 0), encodeVarint(1)),
    encodeBool(3, true),
  );
  const metric = concatBytes(encodeString(1, name), encodeDelimited(7, sum));
  const scope = encodeDelimited(1, encodeString(1, OTLP_EXPORTER_SCOPE));
  const scopeMetrics = encodeDelimited(
    2,
    concatBytes(scope, encodeDelimited(2, metric)),
  );
  const resource = encodeDelimited(
    1,
    encodeAttrs([["service.name", serviceName]]),
  );
  return encodeDelimited(1, concatBytes(resource, scopeMetrics));
}

export type OtlpSpanSpec = {
  traceId: string;
  spanId: string;
  parentSpanId?: string | null;
  name: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attrs?: Array<[string, string | number]>;
};

/** Encode a single Span (opentelemetry.proto.trace.v1.Span). */
function encodeSpanProto(opts: OtlpSpanSpec): Uint8Array {
  const attrs = concatBytes(
    ...(opts.attrs ?? []).map((a) => encodeDelimited(9, encodeAttr(a[0], a[1]))),
  );
  // Status: code=3 (STATUS_CODE_OK = 1)
  const status = encodeDelimited(15, concatBytes(encodeKey(3, 0), encodeVarint(1)));
  return concatBytes(
    encodeHexId(1, opts.traceId),
    encodeHexId(2, opts.spanId),
    opts.parentSpanId ? encodeHexId(4, opts.parentSpanId) : new Uint8Array(0),
    encodeString(5, opts.name),
    concatBytes(encodeKey(6, 0), encodeVarint(1)), // SPAN_KIND_INTERNAL
    encodeFixed64(7, BigInt(opts.startTimeUnixNano)),
    encodeFixed64(8, BigInt(opts.endTimeUnixNano)),
    attrs,
    status,
  );
}

/** ExportTraceServiceRequest (protobuf) — hub-mode / test probe. */
export function encodeResourceSpansProto(
  spans: OtlpSpanSpec[],
  serviceName = "langfuse-web",
): Uint8Array {
  const resource = encodeDelimited(
    1,
    encodeAttrs([["service.name", serviceName]]),
  );
  const spanBytes = concatBytes(
    ...spans.map((s) => encodeDelimited(2, encodeSpanProto(s))),
  );
  const scope = encodeDelimited(1, encodeString(1, OTLP_EXPORTER_SCOPE));
  const scopeSpans = encodeDelimited(2, concatBytes(scope, spanBytes));
  return encodeDelimited(1, concatBytes(resource, scopeSpans));
}

export function otlpContentType(protocol: string): string {
  return protocol === "http/json" ? "application/json" : "application/x-protobuf";
}
