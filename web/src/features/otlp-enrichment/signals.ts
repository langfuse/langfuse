/**
 * OTLP Exporter signal helpers.
 *
 * DB persists `signalLogs` / `signalMetrics` / `signalTraces`.
 * `exportSignals` is an optional UX/API helper — never a Prisma column.
 *
 * Traces are orthogonal hub-mode via `signalTraces` (default false), not part of
 * the Export-as select (logs | metrics | all).
 */

/** UX Export-as select values (logs/metrics only; traces is a separate checkbox). */
export const EXPORT_SIGNALS = ["logs", "metrics", "all"] as const;
export type ExportSignals = (typeof EXPORT_SIGNALS)[number];

/** Export-as select values (logs/metrics only; traces is a separate checkbox). */
export const EXPORT_SIGNALS_UI = ["logs", "metrics", "all"] as const;
export type ExportSignalsUi = (typeof EXPORT_SIGNALS_UI)[number];

/** Warning shown when Hub mode / Traces is enabled. */
export const HUB_TRACES_WARNING =
  "Enable only if apps send OTLP solely to Langfuse (no collector fanout). Re-exporting while also sending traces to the same backend duplicates waterfalls.";

export type SignalFlags = {
  signalLogs: boolean;
  signalMetrics: boolean;
  signalTraces: boolean;
};

/** Map optional exportSignals → DB booleans. `signalTraces` stays orthogonal. */
export function resolveSignalFlags(input: {
  exportSignals?: ExportSignals | null;
  signalLogs?: boolean;
  signalMetrics?: boolean;
  signalTraces?: boolean;
}): SignalFlags {
  const signalTraces = input.signalTraces ?? false;
  if (input.exportSignals === "logs") {
    return { signalLogs: true, signalMetrics: false, signalTraces };
  }
  if (input.exportSignals === "metrics") {
    return { signalLogs: false, signalMetrics: true, signalTraces };
  }
  if (input.exportSignals === "all") {
    return { signalLogs: true, signalMetrics: true, signalTraces };
  }
  return {
    signalLogs: input.signalLogs ?? true,
    signalMetrics: input.signalMetrics ?? false,
    signalTraces,
  };
}

/** Derive UX helper from persisted booleans (for form defaults / get response). */
export function deriveExportSignals(
  signalLogs: boolean,
  signalMetrics: boolean,
): ExportSignalsUi | undefined {
  if (signalLogs && signalMetrics) return "all";
  if (signalLogs && !signalMetrics) return "logs";
  if (!signalLogs && signalMetrics) return "metrics";
  return undefined;
}

/**
 * Initial Export-as select value.
 * A traces-only row (both logs and metrics false) has no Export-as choice.
 * Returning undefined keeps that row from being saved as logs.
 */
export function initialExportSignals(defaults: {
  exportSignals?: ExportSignalsUi | null;
  signalLogs?: boolean | null;
  signalMetrics?: boolean | null;
}): ExportSignalsUi | undefined {
  if (
    defaults.exportSignals === "logs" ||
    defaults.exportSignals === "metrics" ||
    defaults.exportSignals === "all"
  ) {
    return defaults.exportSignals;
  }
  return deriveExportSignals(
    defaults.signalLogs ?? true,
    defaults.signalMetrics ?? false,
  );
}

/** At least one export signal must be on when the integration is enabled. */
export function hasAnyExportSignal(flags: {
  signalLogs?: boolean;
  signalMetrics?: boolean;
  signalTraces?: boolean;
}): boolean {
  return Boolean(flags.signalLogs || flags.signalMetrics || flags.signalTraces);
}

/**
 * Cost is a log or hub-trace attribute. Metrics only count scores.
 * This combination would persist and then export nothing.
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
