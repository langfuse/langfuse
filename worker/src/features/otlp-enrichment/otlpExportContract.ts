/**
 * Pure OTLP Exporter contract helpers.
 *
 * Shared between the worker export path and unit tests.
 * Instrumentation scope is `langfuse.otlp_exporter`.
 * The Prisma table stays `otlp_enrichment_integrations`.
 */

/** OTLP InstrumentationScope.name for logs + metrics + traces. */
export const OTLP_EXPORTER_SCOPE = "langfuse.otlp_exporter";

export type OtlpHttpProtocol = "http/protobuf" | "http/json";

export function normalizeOtlpProtocol(
  protocol: string | null | undefined,
): OtlpHttpProtocol {
  return protocol === "http/json" ? "http/json" : "http/protobuf";
}

/** Same Content-Type mapping for worker export and web Test connection. */
export function otlpContentType(protocol: string): string {
  return normalizeOtlpProtocol(protocol) === "http/json"
    ? "application/json"
    : "application/x-protobuf";
}

/** Always include the attribute; empty string when null/undefined. */
export function normalizeEvalComment(
  comment: string | null | undefined,
): string {
  if (comment == null) return "";
  return typeof comment === "string" ? comment : String(comment);
}

export type ScoreLogAttrInput = {
  name: string;
  value: number | string;
  comment?: string | null;
  source?: string;
  observationId?: string | null;
};

/** Attributes for event.name=langfuse.eval score log/span records. */
export function buildEvalScoreLogAttrs(
  input: ScoreLogAttrInput,
): Array<[string, string | number]> {
  const attrs: Array<[string, string | number]> = [
    ["event.name", "langfuse.eval"],
    ["langfuse_eval_name", input.name],
    [
      "langfuse_eval_value",
      typeof input.value === "number" ? input.value : String(input.value),
    ],
    ["langfuse_eval_comment", normalizeEvalComment(input.comment)],
    ["langfuse_eval_source", input.source ?? "EVAL"],
  ];
  if (input.observationId) {
    attrs.push(["langfuse_observation_id", input.observationId]);
  }
  return attrs;
}

export type SignalGateConfig = {
  exportScores: boolean;
  exportCost: boolean;
  signalLogs: boolean;
  signalMetrics: boolean;
  signalTraces?: boolean;
};

/** Whether the worker should POST /v1/logs for this config + payload. */
export function willExportLogs(
  cfg: SignalGateConfig,
  opts: { hasCostUsd: boolean },
): boolean {
  if (!cfg.signalLogs) return false;
  if (cfg.exportScores) return true;
  if (cfg.exportCost && opts.hasCostUsd) return true;
  return false;
}

/** Whether the worker should POST /v1/metrics (eval count). */
export function willExportMetrics(cfg: SignalGateConfig): boolean {
  return Boolean(cfg.signalMetrics && cfg.exportScores);
}

/**
 * Whether the worker should POST /v1/traces (hub-mode observation tree).
 * Orthogonal to Export-as logs|metrics|all — gated only by signalTraces.
 */
export function willExportTraces(cfg: SignalGateConfig): boolean {
  return Boolean(cfg.signalTraces);
}

/**
 * Master switch:
 * LANGFUSE_OTLP_EXPORTER_ENABLED=true OR LANGFUSE_OTLP_ENRICHMENT_ENABLED=true.
 */
export function resolveOtlpExporterEnabledFromEnv(envLike: {
  LANGFUSE_OTLP_ENRICHMENT_ENABLED?: string;
  LANGFUSE_OTLP_EXPORTER_ENABLED?: string;
}): boolean {
  const a = envLike.LANGFUSE_OTLP_ENRICHMENT_ENABLED;
  const b = envLike.LANGFUSE_OTLP_EXPORTER_ENABLED;
  if (a === "true" || b === "true") return true;
  if (a === "false" || b === "false") return false;
  // Zod defaults enrichment to "true" when unset; mirror that here.
  return true;
}

/**
 * Cost is written on logs or hub traces. The eval-count metric only counts
 * scores. Cost plus metrics, with scores/logs/traces off, would save and then
 * export nothing.
 */
export function isCostOnlyMetricsConfig(cfg: {
  exportScores: boolean;
  exportCost: boolean;
  signalLogs: boolean;
  signalMetrics: boolean;
  signalTraces?: boolean;
}): boolean {
  return (
    cfg.exportCost &&
    !cfg.exportScores &&
    cfg.signalMetrics &&
    !cfg.signalLogs &&
    !cfg.signalTraces
  );
}

/**
 * Comma-separated terms, each a case-insensitive substring.
 * Blank or empty terms match everything.
 */
export function matchesExportFilter(
  value: string | undefined,
  filter: string | null | undefined,
): boolean {
  if (!filter?.trim()) return true;
  const terms = filter
    .split(",")
    .map((term) => term.trim().toLowerCase())
    .filter((term) => term.length > 0);
  if (terms.length === 0) return true;
  const haystack = (value ?? "").toLowerCase();
  return terms.some((term) => haystack.includes(term));
}

/** 32 hex chars for a trace id, 16 for a span id. Non-OTEL ids are folded. */
export function toOtelHexId(id: string, byteLen: number): string {
  const clean = id.replace(/[^0-9a-fA-F]/g, "");
  if (clean.length === byteLen * 2) return clean.toLowerCase();
  let hash = 0xcbf29ce484222325n;
  const bytes = Buffer.from(id, "utf8");
  for (const b of bytes) {
    hash ^= BigInt(b);
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  let out = "";
  let n = hash;
  for (let i = 0; i < 8; i++) {
    out = (n & 0xffn).toString(16).padStart(2, "0") + out;
    n >>= 8n;
  }
  while (out.length < byteLen * 2) out = out + out;
  return out.slice(0, byteLen * 2);
}

/**
 * service.name / deployment.environment from flat metadata keys or a nested
 * resourceAttributes object (including a JSON string).
 */
export function readResourceAttribute(
  metadata: Record<string, unknown> | null | undefined,
  key: string,
): string | undefined {
  if (!metadata || typeof metadata !== "object") return undefined;
  const flat = metadata[`resourceAttributes.${key}`];
  const flatString = asNonEmptyString(flat);
  if (flatString) return flatString;

  let resource: unknown = metadata.resourceAttributes;
  if (typeof resource === "string") {
    const trimmed = resource.trim();
    if (!trimmed) return undefined;
    try {
      resource = JSON.parse(trimmed) as unknown;
    } catch {
      return undefined;
    }
  }
  if (!resource || typeof resource !== "object" || Array.isArray(resource)) {
    return undefined;
  }
  const record = resource as Record<string, unknown>;
  const direct = asNonEmptyString(record[key]);
  if (direct) return direct;

  let current: unknown = record;
  for (const part of key.split(".")) {
    if (!current || typeof current !== "object" || Array.isArray(current)) {
      return undefined;
    }
    current = (current as Record<string, unknown>)[part];
  }
  return asNonEmptyString(current);
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return undefined;
}
