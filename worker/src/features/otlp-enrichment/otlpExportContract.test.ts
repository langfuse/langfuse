import { describe, expect, it } from "vitest";

import {
  buildEvalScoreLogAttrs,
  isCostOnlyMetricsConfig,
  matchesExportFilter,
  normalizeEvalComment,
  normalizeOtlpProtocol,
  OTLP_EXPORTER_SCOPE,
  otlpContentType,
  readResourceAttribute,
  resolveOtlpExporterEnabledFromEnv,
  toOtelHexId,
  willExportLogs,
  willExportMetrics,
  willExportTraces,
} from "./otlpExportContract";

describe("otlpExportContract", () => {
  describe("langfuse_eval_comment", () => {
    it("keeps non-empty comments", () => {
      expect(normalizeEvalComment("judge: ok")).toBe("judge: ok");
      const attrs = buildEvalScoreLogAttrs({
        name: "toxicity",
        value: 0.1,
        comment: "Looks fine",
      });
      expect(attrs).toContainEqual(["langfuse_eval_comment", "Looks fine"]);
    });

    it("emits empty string when comment is null/undefined (field not dropped)", () => {
      expect(normalizeEvalComment(null)).toBe("");
      expect(normalizeEvalComment(undefined)).toBe("");
      const attrsNull = buildEvalScoreLogAttrs({
        name: "toxicity",
        value: 1,
        comment: null,
      });
      expect(attrsNull).toContainEqual(["langfuse_eval_comment", ""]);
      const attrsUndef = buildEvalScoreLogAttrs({
        name: "toxicity",
        value: 1,
      });
      expect(attrsUndef).toContainEqual(["langfuse_eval_comment", ""]);
    });
  });

  describe("protocol Content-Type", () => {
    it("maps http/json and http/protobuf like the web test path", () => {
      expect(normalizeOtlpProtocol("http/json")).toBe("http/json");
      expect(normalizeOtlpProtocol("http/protobuf")).toBe("http/protobuf");
      expect(normalizeOtlpProtocol("grpc")).toBe("http/protobuf");
      expect(otlpContentType("http/json")).toBe("application/json");
      expect(otlpContentType("http/protobuf")).toBe(
        "application/x-protobuf",
      );
      expect(otlpContentType("anything-else")).toBe(
        "application/x-protobuf",
      );
    });
  });

  describe("signal gating (logs | metrics | all | hub traces)", () => {
    it("logs-only exports logs, not metrics or traces", () => {
      const cfg = {
        exportScores: true,
        exportCost: false,
        signalLogs: true,
        signalMetrics: false,
        signalTraces: false,
      };
      expect(willExportLogs(cfg, { hasCostUsd: false })).toBe(true);
      expect(willExportMetrics(cfg)).toBe(false);
      expect(willExportTraces(cfg)).toBe(false);
    });

    it("metrics-only exports metrics, not logs", () => {
      const cfg = {
        exportScores: true,
        exportCost: false,
        signalLogs: false,
        signalMetrics: true,
        signalTraces: false,
      };
      expect(willExportLogs(cfg, { hasCostUsd: false })).toBe(false);
      expect(willExportMetrics(cfg)).toBe(true);
      expect(willExportTraces(cfg)).toBe(false);
    });

    it("all exports logs + metrics; traces stays orthogonal", () => {
      const cfg = {
        exportScores: true,
        exportCost: false,
        signalLogs: true,
        signalMetrics: true,
        signalTraces: false,
      };
      expect(willExportLogs(cfg, { hasCostUsd: false })).toBe(true);
      expect(willExportMetrics(cfg)).toBe(true);
      expect(willExportTraces(cfg)).toBe(false);
    });

    it("hub signalTraces gates /v1/traces independently of Export-as", () => {
      const fanout = {
        exportScores: true,
        exportCost: false,
        signalLogs: true,
        signalMetrics: false,
        signalTraces: false,
      };
      expect(willExportTraces(fanout)).toBe(false);

      const hub = {
        ...fanout,
        signalLogs: false,
        signalMetrics: false,
        signalTraces: true,
      };
      expect(willExportTraces(hub)).toBe(true);
      expect(willExportLogs(hub, { hasCostUsd: false })).toBe(false);
      expect(willExportMetrics(hub)).toBe(false);

      const hubPlusLogs = {
        ...fanout,
        signalTraces: true,
      };
      expect(willExportTraces(hubPlusLogs)).toBe(true);
      expect(willExportLogs(hubPlusLogs, { hasCostUsd: false })).toBe(true);
    });

    it("treats missing signalTraces as off (dual-read safe)", () => {
      expect(
        willExportTraces({
          exportScores: true,
          exportCost: false,
          signalLogs: true,
          signalMetrics: false,
        }),
      ).toBe(false);
    });
  });

  describe("env dual-read", () => {
    it("enables when either EXPORTER or ENRICHMENT is true", () => {
      expect(
        resolveOtlpExporterEnabledFromEnv({
          LANGFUSE_OTLP_ENRICHMENT_ENABLED: "false",
          LANGFUSE_OTLP_EXPORTER_ENABLED: "true",
        }),
      ).toBe(true);
      expect(
        resolveOtlpExporterEnabledFromEnv({
          LANGFUSE_OTLP_ENRICHMENT_ENABLED: "true",
          LANGFUSE_OTLP_EXPORTER_ENABLED: "false",
        }),
      ).toBe(true);
    });

    it("defaults to enabled when both unset", () => {
      expect(resolveOtlpExporterEnabledFromEnv({})).toBe(true);
    });
  });

  it("uses langfuse.otlp_exporter instrumentation scope", () => {
    expect(OTLP_EXPORTER_SCOPE).toBe("langfuse.otlp_exporter");
  });

  describe("eval name filter", () => {
    it("matches any comma-separated substring", () => {
      expect(matchesExportFilter("toxicity", "toxicity,relevance")).toBe(true);
      expect(matchesExportFilter("relevance-v2", "toxicity,relevance")).toBe(
        true,
      );
      expect(matchesExportFilter("helpfulness", "toxicity,relevance")).toBe(
        false,
      );
      expect(matchesExportFilter("anything", "  ,  ")).toBe(true);
      expect(matchesExportFilter("anything", null)).toBe(true);
    });
  });

  describe("OTLP ids", () => {
    it("strips UUID dashes into 16-byte hex", () => {
      expect(toOtelHexId("550e8400-e29b-41d4-a716-446655440000", 16)).toBe(
        "550e8400e29b41d4a716446655440000",
      );
    });

    it("keeps an id that is already the right width", () => {
      expect(toOtelHexId("ab".repeat(16), 16)).toBe("ab".repeat(16));
      expect(toOtelHexId("cd".repeat(8), 8)).toBe("cd".repeat(8));
    });
  });

  describe("resource attributes", () => {
    it("reads flat and nested service.name", () => {
      expect(
        readResourceAttribute(
          { "resourceAttributes.service.name": "flat-app" },
          "service.name",
        ),
      ).toBe("flat-app");
      expect(
        readResourceAttribute(
          { resourceAttributes: { "service.name": "nested-app" } },
          "service.name",
        ),
      ).toBe("nested-app");
      expect(
        readResourceAttribute(
          {
            resourceAttributes: JSON.stringify({
              service: { name: "json-app" },
            }),
          },
          "service.name",
        ),
      ).toBe("json-app");
    });
  });

  it("rejects cost export that only enables metrics", () => {
    expect(
      isCostOnlyMetricsConfig({
        exportScores: false,
        exportCost: true,
        signalLogs: false,
        signalMetrics: true,
        signalTraces: false,
      }),
    ).toBe(true);
    expect(
      isCostOnlyMetricsConfig({
        exportScores: true,
        exportCost: true,
        signalLogs: false,
        signalMetrics: true,
        signalTraces: false,
      }),
    ).toBe(false);
  });
});
