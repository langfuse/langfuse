import { z } from "zod";

import { auditLog } from "@/src/features/audit-logs/auditLog";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import { decrypt, encrypt } from "@langfuse/shared/encryption";
import {
  deriveExportSignals,
  hasAnyExportSignal,
  isCostOnlyMetricsConfig,
  otlpEnrichmentFormSchema,
} from "@/src/features/otlp-enrichment/types";
import { TRPCError } from "@trpc/server";
import { env } from "@/src/env.mjs";
import {
  fetchWithSecureRedirects,
  validateWebhookURL,
  webhookWhitelistFromEnv,
} from "@langfuse/shared/src/server";
import { LangfuseNotFoundError } from "@langfuse/shared";
import { isPrismaRecordNotFoundError } from "@langfuse/shared/src/server";
import {
  encodeEvalCountMetricProto,
  encodeResourceLogsProto,
  encodeResourceSpansProto,
  OTLP_EXPORTER_SCOPE,
  otlpContentType,
} from "@/src/features/otlp-enrichment/otlpProtoEncode";

/**
 * DOM BodyInit rejects Uint8Array<ArrayBufferLike> under strict DOM libs.
 * Copy into a fresh ArrayBuffer (or pass string through) for fetch().
 */
function asFetchBody(body: string | Uint8Array): BodyInit {
  if (typeof body === "string") return body;
  const copy = new ArrayBuffer(body.byteLength);
  new Uint8Array(copy).set(body);
  return copy;
}

const OTLP_URL_OPTIONS = { allowedPorts: "any" as const };

function validateOtlpExportUrl(
  url: string,
  whitelist = webhookWhitelistFromEnv(),
): Promise<void> {
  return validateWebhookURL(url, whitelist, OTLP_URL_OPTIONS);
}

/**
 * Collector posts re-check the URL, pin DNS at connect time, and validate
 * every redirect. Save-time validation does not cover a later redirect or
 * a DNS change. Custom headers are dropped on a cross-origin redirect.
 */
async function postOtlp(
  url: string,
  headers: Record<string, string>,
  body: BodyInit,
): Promise<Response> {
  const whitelist = webhookWhitelistFromEnv();
  await validateOtlpExportUrl(url, whitelist);
  const { response } = await fetchWithSecureRedirects(
    url,
    { method: "POST", headers, body },
    {
      maxRedirects: 5,
      additionalSensitiveHeaders: Object.keys(headers).filter(
        (name) => name.toLowerCase() !== "content-type",
      ),
      redirectValidation: {
        validateUrl: validateOtlpExportUrl,
        whitelist,
        logContext: "OTLP Exporter",
      },
    },
  );
  return response;
}

function isOtlpExporterMasterEnabled(): boolean {
  // Dual-read after zod preprocess.
  return env.LANGFUSE_OTLP_ENRICHMENT_ENABLED === "true";
}

function assertFeatureEnabled() {
  if (!isOtlpExporterMasterEnabled()) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message:
        "OTLP Exporter is disabled (set LANGFUSE_OTLP_EXPORTER_ENABLED or LANGFUSE_OTLP_ENRICHMENT_ENABLED=true)",
    });
  }
}

function logsUrl(endpoint: string): string {
  const base = endpoint.replace(/\/$/, "");
  return base.endsWith("/v1/logs") ? base : `${base}/v1/logs`;
}

function metricsUrl(endpoint: string): string {
  const base = endpoint.replace(/\/$/, "");
  if (base.endsWith("/v1/metrics")) return base;
  if (base.endsWith("/v1/logs")) {
    return base.replace(/\/v1\/logs$/, "/v1/metrics");
  }
  return `${base}/v1/metrics`;
}

function tracesUrl(endpoint: string): string {
  const base = endpoint.replace(/\/$/, "");
  if (base.endsWith("/v1/traces")) return base;
  if (base.endsWith("/v1/logs")) {
    return base.replace(/\/v1\/logs$/, "/v1/traces");
  }
  if (base.endsWith("/v1/metrics")) {
    return base.replace(/\/v1\/metrics$/, "/v1/traces");
  }
  return `${base}/v1/traces`;
}

/**
 * Project Settings → Integrations → OTLP Exporter.
 * Persists per-project OTLP export config (scores/cost → logs/metrics;
 * optional hub-mode signalTraces → /v1/traces).
 *
 * Fanout keeps traces off; hub mode may opt in via signalTraces. Native gRPC
 * (:4317) is out of scope — HTTP/protobuf and HTTP/JSON only. Port validation
 * uses allowedPorts:"any" so :4317/:4318/443 HTTP endpoints are accepted
 * (the gRPC wire protocol is not).
 *
 * Wired in web/src/server/api/root.ts as `otlpEnrichment: otlpEnrichmentRouter`.
 */
export const otlpEnrichmentRouter = createTRPCRouter({
  /** Master switch visibility for the Settings card (any project member). */
  isEnabled: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async () => {
      return { enabled: isOtlpExporterMasterEnabled() };
    }),

  get: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(async ({ input, ctx }) => {
      assertFeatureEnabled();
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "integrations:CRUD",
      });
      const row = await ctx.prisma.otlpEnrichmentIntegration.findFirst({
        where: { projectId: input.projectId },
      });
      if (!row) {
        return { config: null };
      }
      const { encryptedHeaders, ...config } = row;
      return {
        config: {
          ...config,
          // Dual-read: column may be absent on older DBs until migration runs.
          signalTraces: Boolean(
            (config as { signalTraces?: boolean }).signalTraces,
          ),
          hasHeaders: Boolean(encryptedHeaders),
          // UX helper for the Export-as select (derived; not a DB column).
          exportSignals: deriveExportSignals(
            config.signalLogs,
            config.signalMetrics,
          ),
        },
      };
    }),

  update: protectedProjectProcedure
    // ZodEffects (transform) has no .extend — intersect projectId instead.
    .input(z.object({ projectId: z.string() }).and(otlpEnrichmentFormSchema))
    .mutation(async ({ input, ctx }) => {
      assertFeatureEnabled();
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "integrations:CRUD",
      });

      // Reuse webhook SSRF helper; OTLP HTTP collectors typically use :4318/:4317
      // (not only 80/443). Keep global webhook defaults unchanged.
      // :4317 is accepted as an HTTP URL port; native gRPC is out of scope.
      try {
        await validateWebhookURL(
          input.otlpEndpoint,
          webhookWhitelistFromEnv(),
          { allowedPorts: "any" },
        );
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            error instanceof Error
              ? `Invalid OTLP endpoint: ${error.message}`
              : "Invalid OTLP endpoint",
        });
      }

      if (
        !hasAnyExportSignal({
          signalLogs: input.signalLogs,
          signalMetrics: input.signalMetrics,
          signalTraces: input.signalTraces,
        })
      ) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Enable at least one signal: logs, metrics, or hub-mode traces",
        });
      }
      if (!input.exportScores && !input.exportCost) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Enable at least one export: scores or cost",
        });
      }
      if (isCostOnlyMetricsConfig(input)) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message:
            "Cost is exported on logs or hub-mode traces, and metrics only count scores. Enable scores, or enable logs or hub-mode traces.",
        });
      }

      const existing = await ctx.prisma.otlpEnrichmentIntegration.findUnique({
        where: { projectId: input.projectId },
        select: { encryptedHeaders: true },
      });

      let encryptedHeaders = existing?.encryptedHeaders ?? null;
      if (input.headersJson && input.headersJson.trim()) {
        if (!env.ENCRYPTION_KEY && !env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message:
              "Missing environment variable: `ENCRYPTION_KEY` (required to store collector headers).",
          });
        }
        try {
          JSON.parse(input.headersJson);
        } catch {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "headersJson must be valid JSON object",
          });
        }
        encryptedHeaders = encrypt(input.headersJson);
      }

      await auditLog({
        session: ctx.session,
        action: "update",
        resourceType: "otlpEnrichmentIntegration",
        resourceId: input.projectId,
      });

      // exportSignals already stripped by schema transform — only DB booleans remain.
      const { headersJson: _h, projectId, ...config } = input;
      await ctx.prisma.otlpEnrichmentIntegration.upsert({
        where: { projectId },
        create: {
          projectId,
          ...config,
          encryptedHeaders,
        },
        update: {
          ...config,
          encryptedHeaders,
        },
      });
    }),

  delete: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      assertFeatureEnabled();
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "integrations:CRUD",
      });
      await auditLog({
        session: ctx.session,
        action: "delete",
        resourceType: "otlpEnrichmentIntegration",
        resourceId: input.projectId,
      });
      try {
        await ctx.prisma.otlpEnrichmentIntegration.delete({
          where: { projectId: input.projectId },
        });
      } catch (error) {
        if (isPrismaRecordNotFoundError(error)) {
          throw new LangfuseNotFoundError(
            "OTLP Exporter integration not found",
          );
        }
        throw error;
      }
    }),

  /**
   * Test connection: prefer direct OTLP ping to the project collector;
   * fall back to OTLP_ENRICHMENT_BRIDGE_URL /api/test.
   * Uses the same protocol + Content-Type as the worker exporter.
   * When signalTraces is on, also probes /v1/traces.
   */
  test: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      assertFeatureEnabled();
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "integrations:CRUD",
      });
      const row = await ctx.prisma.otlpEnrichmentIntegration.findUnique({
        where: { projectId: input.projectId },
      });
      if (!row) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Save the integration before testing",
        });
      }

      const extraHeaders: Record<string, string> = {};
      if (row.encryptedHeaders) {
        try {
          Object.assign(
            extraHeaders,
            JSON.parse(decrypt(row.encryptedHeaders)) as Record<string, string>,
          );
        } catch {
          /* ignore decrypt for test */
        }
      }

      const protocol =
        row.protocol === "http/json" ? "http/json" : "http/protobuf";
      const nowNs = String(BigInt(Date.now()) * 1_000_000n);
      const contentType = otlpContentType(protocol);
      const errors: string[] = [];
      const signalTraces = Boolean(
        (row as { signalTraces?: boolean }).signalTraces,
      );

      // Align portal test encoding with worker export (same protocol + Content-Type).
      if (row.signalLogs) {
        const logSpec = {
          body: "otlp exporter test",
          attrs: [
            ["event.name", "langfuse.eval"],
            ["langfuse_eval_name", "otlp_exporter_test"],
            ["langfuse_eval_value", 1],
            ["langfuse_eval_comment", "test connection"],
            ["langfuse_eval_source", "TEST"],
          ] as Array<[string, string | number]>,
          traceId: "0".repeat(32),
          spanId: "0".repeat(16),
        };
        const body = asFetchBody(
          protocol === "http/json"
            ? JSON.stringify({
                resourceLogs: [
                  {
                    resource: {
                      attributes: [
                        {
                          key: "service.name",
                          value: { stringValue: "langfuse-web" },
                        },
                      ],
                    },
                    scopeLogs: [
                      {
                        scope: { name: OTLP_EXPORTER_SCOPE },
                        logRecords: [
                          {
                            timeUnixNano: nowNs,
                            severityText: "INFO",
                            body: { stringValue: logSpec.body },
                            attributes: logSpec.attrs.map(([key, value]) =>
                              typeof value === "number"
                                ? { key, value: { doubleValue: value } }
                                : { key, value: { stringValue: value } },
                            ),
                            traceId: logSpec.traceId,
                            spanId: logSpec.spanId,
                          },
                        ],
                      },
                    ],
                  },
                ],
              })
            : encodeResourceLogsProto([logSpec]),
        );
        try {
          const res = await postOtlp(
            logsUrl(row.otlpEndpoint),
            { ...extraHeaders, "Content-Type": contentType },
            body,
          );
          if (!res.ok) {
            const text = await res.text().catch(() => "");
            errors.push(`logs HTTP ${res.status}: ${text.slice(0, 160)}`);
          }
        } catch (e) {
          errors.push(
            e instanceof Error ? e.message : "logs request failed",
          );
        }
      }

      if (row.signalMetrics) {
        const body = asFetchBody(
          protocol === "http/json"
            ? JSON.stringify({
                resourceMetrics: [
                  {
                    resource: {
                      attributes: [
                        {
                          key: "service.name",
                          value: { stringValue: "langfuse-web" },
                        },
                      ],
                    },
                    scopeMetrics: [
                      {
                        scope: { name: OTLP_EXPORTER_SCOPE },
                        metrics: [
                          {
                            name: "langfuse.eval.test",
                            sum: {
                              dataPoints: [
                                {
                                  asDouble: 1,
                                  startTimeUnixNano: String(
                                    BigInt(nowNs) - 1_000_000n,
                                  ),
                                  timeUnixNano: nowNs,
                                  attributes: [
                                    {
                                      key: "kind",
                                      value: { stringValue: "connection_test" },
                                    },
                                  ],
                                },
                              ],
                              aggregationTemporality: 1,
                              isMonotonic: true,
                            },
                          },
                        ],
                      },
                    ],
                  },
                ],
              })
            : encodeEvalCountMetricProto(
                "langfuse.eval.test",
                1,
                "connection_test",
              ),
        );
        try {
          const res = await postOtlp(
            metricsUrl(row.otlpEndpoint),
            { ...extraHeaders, "Content-Type": contentType },
            body,
          );
          if (!res.ok) {
            const text = await res.text().catch(() => "");
            errors.push(`metrics HTTP ${res.status}: ${text.slice(0, 160)}`);
          }
        } catch (e) {
          errors.push(
            e instanceof Error ? e.message : "metrics request failed",
          );
        }
      }

      if (signalTraces) {
        const spanSpec = {
          traceId: "0".repeat(32),
          spanId: "0".repeat(16),
          name: "langfuse.otlp_exporter.test",
          startTimeUnixNano: nowNs,
          endTimeUnixNano: nowNs,
          attrs: [
            ["event.name", "langfuse.eval"],
            ["langfuse_eval_name", "otlp_exporter_test"],
            ["langfuse_eval_value", 1],
            ["langfuse_eval_comment", "test connection"],
            ["langfuse_eval_source", "TEST"],
          ] as Array<[string, string | number]>,
        };
        const body = asFetchBody(
          protocol === "http/json"
            ? JSON.stringify({
                resourceSpans: [
                  {
                    resource: {
                      attributes: [
                        {
                          key: "service.name",
                          value: { stringValue: "langfuse-web" },
                        },
                      ],
                    },
                    scopeSpans: [
                      {
                        scope: { name: OTLP_EXPORTER_SCOPE },
                        spans: [
                          {
                            traceId: spanSpec.traceId,
                            spanId: spanSpec.spanId,
                            name: spanSpec.name,
                            kind: 1,
                            startTimeUnixNano: spanSpec.startTimeUnixNano,
                            endTimeUnixNano: spanSpec.endTimeUnixNano,
                            attributes: spanSpec.attrs.map(([key, value]) =>
                              typeof value === "number"
                                ? { key, value: { doubleValue: value } }
                                : { key, value: { stringValue: value } },
                            ),
                            status: { code: 1 },
                          },
                        ],
                      },
                    ],
                  },
                ],
              })
            : encodeResourceSpansProto([spanSpec]),
        );
        try {
          const res = await postOtlp(
            tracesUrl(row.otlpEndpoint),
            { ...extraHeaders, "Content-Type": contentType },
            body,
          );
          if (!res.ok) {
            const text = await res.text().catch(() => "");
            errors.push(`traces HTTP ${res.status}: ${text.slice(0, 160)}`);
          }
        } catch (e) {
          errors.push(
            e instanceof Error ? e.message : "traces request failed",
          );
        }
      }

      if (errors.length === 0) {
        await ctx.prisma.otlpEnrichmentIntegration.update({
          where: { projectId: input.projectId },
          data: { lastExportAt: new Date(), lastError: null, lastErrorAt: null },
        });
        return {
          ok: true,
          message: `OK — direct OTLP (${protocol}, ${contentType})`,
        };
      }

      // Optional bridge fallback
      const bridgeUrl = env.OTLP_ENRICHMENT_BRIDGE_URL;
      if (!bridgeUrl) {
        const message = errors.join("; ");
        await ctx.prisma.otlpEnrichmentIntegration.update({
          where: { projectId: input.projectId },
          data: {
            lastError: message.slice(0, 500),
            lastErrorAt: new Date(),
          },
        });
        return { ok: false, message };
      }

      try {
        const bridgeEndpoint = `${bridgeUrl.replace(/\/$/, "")}/api/test`;
        // Operator-configured bridge. Do not follow redirects: a 3xx must not
        // carry the collector config to another host. Private bridge hosts
        // stay reachable; the per-project collector URL is the SSRF boundary.
        const res = await fetch(bridgeEndpoint, {
          method: "POST",
          redirect: "manual",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            enabled: true,
            otlp_endpoint: row.otlpEndpoint,
            protocol: row.protocol,
            export_scores: row.exportScores,
            export_cost: row.exportCost,
            signal_logs: row.signalLogs,
            signal_metrics: row.signalMetrics,
            signal_traces: signalTraces,
            headers_json: row.encryptedHeaders
              ? decrypt(row.encryptedHeaders)
              : "{}",
          }),
        });
        if (res.status >= 300 && res.status < 400) {
          throw new Error(`bridge redirect blocked (HTTP ${res.status})`);
        }
        const json = (await res.json()) as { ok?: boolean; message?: string };
        const ok = Boolean(json.ok);
        const message = json.message ?? `HTTP ${res.status}`;
        await ctx.prisma.otlpEnrichmentIntegration.update({
          where: { projectId: input.projectId },
          data: ok
            ? { lastExportAt: new Date(), lastError: null, lastErrorAt: null }
            : {
                lastError: message.slice(0, 500),
                lastErrorAt: new Date(),
              },
        });
        return { ok, message: ok ? `${message} (via bridge)` : message };
      } catch (e) {
        const message = [
          ...errors,
          e instanceof Error ? e.message : "bridge test failed",
        ].join("; ");
        await ctx.prisma.otlpEnrichmentIntegration.update({
          where: { projectId: input.projectId },
          data: {
            lastError: message.slice(0, 500),
            lastErrorAt: new Date(),
          },
        });
        return { ok: false, message };
      }
    }),
});
