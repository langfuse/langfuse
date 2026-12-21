import { z } from "zod";

import {
  deriveExportSignals,
  resolveSignalFlags,
} from "@/src/features/otlp-enrichment/signals";

export {
  deriveExportSignals,
  EXPORT_SIGNALS,
  EXPORT_SIGNALS_UI,
  HUB_TRACES_WARNING,
  hasAnyExportSignal,
  initialExportSignals,
  isCostOnlyMetricsConfig,
  resolveSignalFlags,
} from "@/src/features/otlp-enrichment/signals";
export type {
  ExportSignals,
  ExportSignalsUi,
  SignalFlags,
} from "@/src/features/otlp-enrichment/signals";

/**
 * Settings → OTLP Exporter form / tRPC update input.
 *
 * Persist: enabled, otlpEndpoint, protocol, exportScores, exportCost,
 * signalLogs, signalMetrics, signalTraces, filters, headersJson (write-only).
 *
 * Optional `exportSignals`: "logs" | "metrics" | "all" maps onto logs/metrics
 * booleans. Hub-mode traces use orthogonal `signalTraces` (default false).
 */
export const otlpEnrichmentFormSchema = z
  .object({
    enabled: z.boolean(),
    otlpEndpoint: z.url().transform((v) => new URL(v).href.replace(/\/$/, "")),
    protocol: z.enum(["http/protobuf", "http/json"]).default("http/protobuf"),
    exportScores: z.boolean().default(true),
    exportCost: z.boolean().default(false),
    signalLogs: z.boolean().default(true),
    signalMetrics: z.boolean().default(false),
    signalTraces: z.boolean().default(false),
    /**
     * Optional UX helper. Not a DB column — stripped after map.
     * Prefer binding UI select to this; still send signalLogs/signalMetrics.
     */
    exportSignals: z.enum(["logs", "metrics", "all"]).optional(),
    filterEvalNames: z.string().optional(),
    filterEnvironment: z.string().optional(),
    // Write-only: blank keeps persisted encrypted headers JSON.
    headersJson: z.string().optional(),
  })
  .transform((val) => {
    const resolved = resolveSignalFlags({
      exportSignals: val.exportSignals,
      signalLogs: val.signalLogs,
      signalMetrics: val.signalMetrics,
      signalTraces: val.signalTraces,
    });
    return {
      enabled: val.enabled,
      otlpEndpoint: val.otlpEndpoint,
      protocol: val.protocol,
      exportScores: val.exportScores,
      exportCost: val.exportCost,
      signalLogs: resolved.signalLogs,
      signalMetrics: resolved.signalMetrics,
      signalTraces: resolved.signalTraces,
      filterEvalNames: val.filterEvalNames,
      filterEnvironment: val.filterEnvironment,
      headersJson: val.headersJson,
    };
  });

/** Parsed update payload (no exportSignals — safe for Prisma upsert). */
export type OtlpEnrichmentFormValues = z.infer<typeof otlpEnrichmentFormSchema>;

/** Raw form values before transform (includes optional exportSignals). */
export type OtlpEnrichmentFormInput = z.input<typeof otlpEnrichmentFormSchema>;
