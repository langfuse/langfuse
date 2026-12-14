import { describe, expect, it } from "vitest";

import {
  deriveExportSignals,
  hasAnyExportSignal,
  HUB_TRACES_WARNING,
  initialExportSignals,
  isCostOnlyMetricsConfig,
  otlpEnrichmentFormSchema,
  resolveSignalFlags,
} from "@/src/features/otlp-enrichment/types";

describe("OTLP Exporter signals (fanout + hub)", () => {
  it("maps exportSignals logs|metrics|all onto DB booleans", () => {
    expect(resolveSignalFlags({ exportSignals: "logs" })).toEqual({
      signalLogs: true,
      signalMetrics: false,
      signalTraces: false,
    });
    expect(resolveSignalFlags({ exportSignals: "metrics" })).toEqual({
      signalLogs: false,
      signalMetrics: true,
      signalTraces: false,
    });
    expect(resolveSignalFlags({ exportSignals: "all" })).toEqual({
      signalLogs: true,
      signalMetrics: true,
      signalTraces: false,
    });
  });

  it("keeps signalTraces orthogonal to Export-as select", () => {
    expect(
      resolveSignalFlags({
        exportSignals: "logs",
        signalTraces: true,
      }),
    ).toEqual({
      signalLogs: true,
      signalMetrics: false,
      signalTraces: true,
    });
    expect(
      resolveSignalFlags({
        signalLogs: false,
        signalMetrics: false,
        signalTraces: true,
      }),
    ).toEqual({
      signalLogs: false,
      signalMetrics: false,
      signalTraces: true,
    });
  });

  it("schema accepts signalTraces and strips exportSignals", () => {
    const parsed = otlpEnrichmentFormSchema.parse({
      enabled: true,
      otlpEndpoint: "http://otelcol:4318/",
      protocol: "http/json",
      exportScores: true,
      exportCost: false,
      signalLogs: false,
      signalMetrics: false,
      signalTraces: true,
      exportSignals: "all",
    });
    expect(parsed.signalLogs).toBe(true);
    expect(parsed.signalMetrics).toBe(true);
    expect(parsed.signalTraces).toBe(true);
    expect(parsed).not.toHaveProperty("exportSignals");
    expect(parsed.otlpEndpoint).toBe("http://otelcol:4318");
  });

  it("defaults signalTraces to false when omitted", () => {
    const parsed = otlpEnrichmentFormSchema.parse({
      enabled: true,
      otlpEndpoint: "http://otelcol:4318",
      protocol: "http/protobuf",
      exportScores: true,
      exportCost: false,
      signalLogs: true,
      signalMetrics: false,
    });
    expect(parsed.signalTraces).toBe(false);
  });

  it("deriveExportSignals round-trips booleans", () => {
    expect(deriveExportSignals(true, false)).toBe("logs");
    expect(deriveExportSignals(false, true)).toBe("metrics");
    expect(deriveExportSignals(true, true)).toBe("all");
    expect(deriveExportSignals(false, false)).toBeUndefined();
  });

  it("does not default a traces-only config to logs", () => {
    expect(
      initialExportSignals({
        signalLogs: false,
        signalMetrics: false,
      }),
    ).toBeUndefined();
    expect(initialExportSignals({})).toBe("logs");
    const parsed = otlpEnrichmentFormSchema.parse({
      enabled: true,
      otlpEndpoint: "http://127.0.0.1:4318",
      protocol: "http/protobuf",
      exportScores: true,
      exportCost: false,
      signalLogs: false,
      signalMetrics: false,
      signalTraces: true,
    });
    expect(parsed.signalLogs).toBe(false);
    expect(parsed.signalMetrics).toBe(false);
    expect(parsed.signalTraces).toBe(true);
  });

  it("hasAnyExportSignal requires at least one of logs|metrics|traces", () => {
    expect(
      hasAnyExportSignal({
        signalLogs: false,
        signalMetrics: false,
        signalTraces: false,
      }),
    ).toBe(false);
    expect(
      hasAnyExportSignal({
        signalLogs: false,
        signalMetrics: false,
        signalTraces: true,
      }),
    ).toBe(true);
    expect(HUB_TRACES_WARNING).toMatch(/duplicates waterfalls/i);
  });

  it("rejects cost export that only enables metrics", () => {
    expect(
      isCostOnlyMetricsConfig({
        exportScores: false,
        exportCost: true,
        signalLogs: false,
        signalMetrics: true,
      }),
    ).toBe(true);
  });
});
