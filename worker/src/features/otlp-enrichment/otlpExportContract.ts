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
