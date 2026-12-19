/**
 * After eval score persistence, export scores and optional cost as OTLP
 * logs and/or metrics to the project's collector.
 *
 * Hub mode: when cfg.signalTraces, also re-export the Langfuse observation
 * tree for payload.traceId as OTLP /v1/traces, with eval score/comment/cost
 * attributes. Leave signalTraces off when the collector already receives the
 * application's traces, or the same backend shows duplicate waterfalls.
 *
 * Priority:
 * 1. Direct OTLP HTTP (json or protobuf) → cfg.otlpEndpoint
 * 2. Optional bridge OTLP_ENRICHMENT_BRIDGE_URL → POST /v1/score
 *
 * Log/metric contract:
 * - event.name=langfuse.eval + langfuse_eval_* (incl. langfuse_eval_comment)
 * - event.name=langfuse.cost + langfuse_cost_usd
 * - resource service.name = app that emitted the GenAI trace (not langfuse-worker)
 * - correlation via trace.id + span.id (OTEL root span id when 16 hex)
 */
import { prisma } from "@langfuse/shared/src/db";
import { decrypt } from "@langfuse/shared/encryption";
import {
  fetchWithSecureRedirects,
  getLatencyAndTotalCostForObservationsByTraces,
  getObservationById,
  getObservationsForTrace,
  getObservationsForTraceFromEventsTable,
  logger,
  validateWebhookURL,
  webhookWhitelistFromEnv,
} from "@langfuse/shared/src/server";
import { env } from "../../env";
import {
  buildEvalScoreLogAttrs,
  isCostOnlyMetricsConfig,
  matchesExportFilter,
  normalizeOtlpProtocol,
  OTLP_EXPORTER_SCOPE,
  otlpContentType,
  readResourceAttribute,
  resolveOtlpExporterEnabledFromEnv,
  toOtelHexId,
  willExportMetrics,
  willExportTraces,
} from "./otlpExportContract";

/** Fallback when observation metadata has no resourceAttributes.service.name. */
const SERVICE_UNKNOWN = "unknown";

export type OtlpEnrichmentScorePayload = {
  projectId: string;
  scoreId: string;
  name: string;
  value: number | string;
  comment?: string | null;
  source?: string;
  traceId?: string | null;
  observationId?: string | null;
  environment?: string;
  /** Optional USD cost correlated with the observation (exportCost). */
  costUsd?: number | null;
  /**
   * The caller offers the run cost to one score at a time. A score that is
   * filtered out leaves this true for the next score. A score that exports
   * claims it so the same USD amount is not emitted again.
   */
  emitCost?: boolean;
};

function toFiniteNumber(value: unknown): number | null {
  if (value == null) return null;
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (
    typeof value === "object" &&
    value !== null &&
    "toNumber" in value &&
    typeof (value as { toNumber: unknown }).toNumber === "function"
  ) {
    try {
      const n = (value as { toNumber: () => number }).toNumber();
      return Number.isFinite(n) ? n : null;
    } catch {
      return null;
    }
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function hasCostUsd(costUsd: number | null | undefined): costUsd is number {
  return typeof costUsd === "number" && Number.isFinite(costUsd);
}

/**
 * When exportCost is on but eval metadata omitted totalCost/costUsd,
 * resolve USD from ClickHouse (observation first, else sum for the trace).
 * Read-only cost lookup (traces re-export is gated separately by signalTraces).
 */
async function resolveCostUsdFromClickhouse(
  payload: OtlpEnrichmentScorePayload,
): Promise<number | null> {
  const { projectId, observationId, traceId } = payload;
  try {
    if (observationId) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- routing wrapper covers observations + events tables
        const observation = await getObservationById({
          id: observationId,
          projectId,
          preferredClickhouseService: "ReadOnly",
          ...(traceId ? { traceId } : {}),
        });
        if (observation) {
          const fromTotal = toFiniteNumber(observation.totalCost);
          if (fromTotal != null) return fromTotal;
          const fromDetails = toFiniteNumber(
            (observation as { costDetails?: Record<string, unknown> })
              .costDetails?.total,
          );
          if (fromDetails != null) return fromDetails;
        }
      } catch (obsErr) {
        // NotFound / transient: fall through to trace-level sum when possible.
        logger.debug(
          "otlp-enrichment: observation cost lookup miss; trying trace sum",
          obsErr,
        );
      }
    }

    if (traceId) {
      const rows = await getLatencyAndTotalCostForObservationsByTraces(
        projectId,
        [traceId],
      );
      const fromTrace = toFiniteNumber(rows[0]?.totalCost);
      if (fromTrace != null) return fromTrace;
    }
  } catch (e) {
    logger.warn(
      "otlp-enrichment: ClickHouse cost lookup failed; exporting without cost",
      e,
    );
  }
  return null;
}

type IntegrationRow = NonNullable<
  Awaited<ReturnType<typeof prisma.otlpEnrichmentIntegration.findUnique>>
>;

type LogSpec = {
  body: string;
  attrs: Array<[string, string | number]>;
  traceId?: string | null;
  spanId?: string | null;
};

type AppResourceContext = {
  /** OTLP resource attrs — must match the app APM service for Logs tab. */
  resourceAttrs: Array<[string, string]>;
  /** Root span id (16 hex) = Elastic transaction.id when available. */
  rootSpanId: string | null;
};

function isMasterEnabled(): boolean {
  // Dual-read: LANGFUSE_OTLP_EXPORTER_ENABLED || LANGFUSE_OTLP_ENRICHMENT_ENABLED
  return resolveOtlpExporterEnabledFromEnv({
    LANGFUSE_OTLP_ENRICHMENT_ENABLED: env.LANGFUSE_OTLP_ENRICHMENT_ENABLED,
    LANGFUSE_OTLP_EXPORTER_ENABLED: env.LANGFUSE_OTLP_EXPORTER_ENABLED,
  });
}

function isOtelSpanId(id: string | null | undefined): id is string {
  return typeof id === "string" && /^[0-9a-fA-F]{16}$/.test(id);
}

/**
 * Resolve app service.name (+ env) and root span id from Langfuse observations.
 */
async function resolveAppResourceContext(
  payload: OtlpEnrichmentScorePayload,
): Promise<AppResourceContext> {
  const fallbackEnv = payload.environment?.trim() || undefined;
  const fallbackAttrs: Array<[string, string]> = [
    ["service.name", SERVICE_UNKNOWN],
  ];
  if (fallbackEnv) {
    fallbackAttrs.push(["deployment.environment", fallbackEnv]);
  }
  const fallback: AppResourceContext = {
    resourceAttrs: fallbackAttrs,
    rootSpanId: isOtelSpanId(payload.observationId)
      ? payload.observationId
      : null,
  };

  const { projectId, traceId, observationId } = payload;
  // Trace-level scores have a traceId and no observationId. Still resolve
  // service.name from the trace root instead of leaving it unknown.
  if (!traceId) return fallback;

  try {
    type ObsRow = {
      id: string;
      parentObservationId?: string | null;
      metadata?: Record<string, unknown> | null;
      /** True when metadata came from a query that selected it. */
      metadataLoaded?: boolean;
    };

    let byId: Map<string, ObsRow> | null = null;

    try {
      const legacy = (await getObservationsForTrace({
        traceId,
        projectId,
        includeIO: false,
        preferredClickhouseService: "ReadOnly",
      })) as ObsRow[];
      // includeIO: false does not select metadata. convertObservation still
      // sets metadata to {}, which is truthy and would skip the root read.
      if (legacy.length > 0) {
        byId = new Map(
          legacy.filter((r) => r?.id).map((r) => {
            const row: ObsRow = {
              id: r.id,
              parentObservationId: r.parentObservationId,
            };
            return [r.id, row] as const;
          }),
        );
      }
    } catch (listErr) {
      logger.debug(
        "otlp-enrichment: getObservationsForTrace failed; walking parents",
        listErr,
      );
    }

    // Spans that live only in the events table are invisible to the legacy
    // list. A trace-level score has no observation id, so it cannot fall
    // through to getObservationById unless this list finds the root.
    if (!byId || byId.size === 0) {
      try {
        const events = await getObservationsForTraceFromEventsTable({
          projectId,
          traceId,
          selectMetadata: true,
        });
        if (events.observations.length > 0) {
          byId = new Map(
            events.observations.filter((r) => r?.id).map((r) => {
              const row: ObsRow = {
                id: r.id,
                parentObservationId: r.parentObservationId,
                metadata: (r.metadata ?? {}) as Record<string, unknown>,
                metadataLoaded: true,
              };
              return [r.id, row] as const;
            }),
          );
        }
      } catch (eventsErr) {
        logger.debug(
          "otlp-enrichment: events-table observation list failed",
          eventsErr,
        );
      }
    }

    const loadOne = async (id: string): Promise<ObsRow | null> => {
      if (byId?.has(id)) return byId.get(id) ?? null;
      try {
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- routing wrapper
        const obs = await getObservationById({
          id,
          projectId,
          preferredClickhouseService: "ReadOnly",
          traceId,
        });
        if (!obs) return null;
        const row: ObsRow = {
          id: obs.id,
          parentObservationId: obs.parentObservationId,
          metadata: (obs.metadata ?? {}) as Record<string, unknown>,
        };
        byId?.set(id, row);
        return row;
      } catch {
        return null;
      }
    };

    let current: ObsRow | null = null;
    if (observationId) {
      current = await loadOne(observationId);
      if (!current) return fallback;
      const seen = new Set<string>();
      while (current.id && !seen.has(current.id)) {
        seen.add(current.id);
        const parentId = current.parentObservationId;
        if (!parentId) break;
        const parent = await loadOne(parentId);
        if (!parent) break;
        current = parent;
      }
    } else {
      const rows = byId ? [...byId.values()] : [];
      current =
        rows.find((row) => !row.parentObservationId) ??
        rows.find(
          (row) =>
            !row.parentObservationId || !byId?.has(row.parentObservationId),
        ) ??
        rows[0] ??
        null;
      if (!current) return fallback;
    }

    // Legacy list rows never carry metadata. Events-table rows already do.
    if (!current.metadataLoaded && current.metadata == null) {
      try {
        // eslint-disable-next-line @typescript-eslint/no-deprecated -- routing wrapper
        const rootObs = await getObservationById({
          id: current.id,
          projectId,
          preferredClickhouseService: "ReadOnly",
          traceId,
        });
        if (rootObs?.metadata) {
          current = {
            ...current,
            metadata: rootObs.metadata as Record<string, unknown>,
          };
        }
      } catch {
        // Keep the id/parent row; service.name falls back to unknown.
      }
    }
    const serviceName =
      readResourceAttribute(current.metadata, "service.name") ??
      SERVICE_UNKNOWN;
    const deploymentEnv =
      readResourceAttribute(current.metadata, "deployment.environment") ??
      fallbackEnv;

    const resourceAttrs: Array<[string, string]> = [
      ["service.name", serviceName],
    ];
    if (deploymentEnv) {
      resourceAttrs.push(["deployment.environment", deploymentEnv]);
    }

    const rootSpanId = isOtelSpanId(current.id)
      ? current.id
      : isOtelSpanId(observationId)
        ? observationId
        : null;

    if (serviceName === SERVICE_UNKNOWN) {
      logger.warn(
        "otlp-enrichment: no resourceAttributes.service.name on root observation; APM Logs tab will not show under app service",
        { traceId, observationId, rootId: current.id },
      );
    }

    return { resourceAttrs, rootSpanId };
  } catch (e) {
    logger.warn(
      "otlp-enrichment: failed to resolve app service.name from trace",
      e,
    );
    return fallback;
  }
}

function nowUnixNano(): string {
  return String(BigInt(Date.now()) * 1_000_000n);
}

function attrAny(key: string, value: string | number) {
  return typeof value === "number"
    ? { key, value: { doubleValue: value } }
    : { key, value: { stringValue: value } };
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

type SpanSpec = {
  traceId: string;
  spanId: string;
  parentSpanId?: string | null;
  name: string;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attrs: Array<[string, string | number]>;
};

function dateToUnixNano(value: Date | string | null | undefined): string {
  const ms =
    value instanceof Date
      ? value.getTime()
      : value
        ? new Date(value).getTime()
        : Date.now();
  const safe = Number.isFinite(ms) ? ms : Date.now();
  return String(BigInt(safe) * 1_000_000n);
}

function wrapResourceSpansJson(
  spans: SpanSpec[],
  resourceAttrs: Array<[string, string]>,
) {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: resourceAttrs.map(([k, v]) => attrAny(k, v)),
        },
        scopeSpans: [
          {
            scope: { name: OTLP_EXPORTER_SCOPE },
            spans: spans.map((s) => {
              const span: Record<string, unknown> = {
                traceId: s.traceId,
                spanId: s.spanId,
                name: s.name,
                kind: 1,
                startTimeUnixNano: s.startTimeUnixNano,
                endTimeUnixNano: s.endTimeUnixNano,
                attributes: s.attrs.map(([k, v]) => attrAny(k, v)),
                status: { code: 1 },
              };
              if (s.parentSpanId) span.parentSpanId = s.parentSpanId;
              return span;
            }),
          },
        ],
      },
    ],
  };
}

function encodeSpanProto(opts: SpanSpec): Buffer {
  const attrs = Buffer.concat(
    opts.attrs.map((a) => encodeDelimited(9, encodeAttr(a[0], a[1]))),
  );
  const status = encodeDelimited(
    15,
    Buffer.concat([encodeKey(3, 0), encodeVarint(1)]),
  );
  return Buffer.concat([
    encodeHexId(1, opts.traceId),
    encodeHexId(2, opts.spanId),
    opts.parentSpanId ? encodeHexId(4, opts.parentSpanId) : Buffer.alloc(0),
    encodeString(5, opts.name),
    Buffer.concat([encodeKey(6, 0), encodeVarint(1)]),
    encodeFixed64(7, BigInt(opts.startTimeUnixNano)),
    encodeFixed64(8, BigInt(opts.endTimeUnixNano)),
    attrs,
    status,
  ]);
}

function encodeResourceSpansProto(
  spans: SpanSpec[],
  resourceAttrs: Array<[string, string]>,
): Buffer {
  const resource = encodeDelimited(1, encodeAttrs(resourceAttrs));
  const spanBytes = Buffer.concat(
    spans.map((s) => encodeDelimited(2, encodeSpanProto(s))),
  );
  const scope = encodeDelimited(1, encodeString(1, OTLP_EXPORTER_SCOPE));
  const scopeSpans = encodeDelimited(2, Buffer.concat([scope, spanBytes]));
  return encodeDelimited(1, Buffer.concat([resource, scopeSpans]));
}

/**
 * Build OTLP spans from Langfuse observations for hub-mode re-export.
 * Preserves OTEL span/trace ids when available; enriches score-linked (or root)
 * span with the same langfuse_eval_* attrs used on logs.
 */
async function buildObservationTreeSpans(
  payload: OtlpEnrichmentScorePayload,
  cfg: IntegrationRow,
): Promise<{ spans: SpanSpec[]; resourceAttrs: Array<[string, string]> } | null> {
  const traceIdRaw = payload.traceId;
  if (!traceIdRaw) return null;

  type ObsRow = {
    id: string;
    name?: string | null;
    type?: string | null;
    parentObservationId?: string | null;
    startTime?: Date | string | null;
    endTime?: Date | string | null;
    metadata?: Record<string, unknown> | null;
    /** True when metadata came from a query that selected it. */
    metadataLoaded?: boolean;
  };

  let rows: ObsRow[] = [];
  try {
    const legacy = (await getObservationsForTrace({
      traceId: traceIdRaw,
      projectId: payload.projectId,
      includeIO: false,
      preferredClickhouseService: "ReadOnly",
    })) as ObsRow[];
    // includeIO: false does not select metadata. convertObservation still
    // sets metadata to {}, which must not count as loaded.
    if (legacy.length > 0) {
      rows = legacy.flatMap((row) =>
        row?.id
          ? [
              {
                id: row.id,
                name: row.name,
                type: row.type,
                parentObservationId: row.parentObservationId,
                startTime: row.startTime,
                endTime: row.endTime,
              },
            ]
          : [],
      );
    }
  } catch (e) {
    logger.debug(
      "otlp-enrichment: getObservationsForTrace failed for hub traces",
      e,
    );
  }

  // Spans that live only in the events table are invisible to the legacy
  // observations list. Same fallback as resolveAppResourceContext.
  if (rows.length === 0) {
    try {
      const events = await getObservationsForTraceFromEventsTable({
        projectId: payload.projectId,
        traceId: traceIdRaw,
        selectMetadata: true,
      });
      rows = events.observations.flatMap((row) =>
        row?.id
          ? [
              {
                id: row.id,
                name: row.name,
                type: row.type,
                parentObservationId: row.parentObservationId,
                startTime: row.startTime,
                endTime: row.endTime,
                metadata: (row.metadata ?? {}) as Record<string, unknown>,
                metadataLoaded: true,
              },
            ]
          : [],
      );
    } catch (eventsErr) {
      logger.debug(
        "otlp-enrichment: events-table observation list failed for hub traces",
        eventsErr,
      );
    }
  }

  if (!rows.length) {
    logger.debug("otlp-enrichment: no observations for hub traces", {
      traceId: traceIdRaw,
    });
    return null;
  }

  const otelTraceId = toOtelHexId(traceIdRaw, 16);
  const idMap = new Map<string, string>();
  for (const row of rows) {
    if (row?.id) idMap.set(row.id, toOtelHexId(row.id, 8));
  }

  // Enrich the score-linked observation span when present; else the root.
  const linkedId = payload.observationId;
  const root =
    rows.find((r) => !r.parentObservationId) ??
    rows.find((r) => r.id && !rows.some((o) => o.parentObservationId === r.id)) ??
    rows[0];
  const enrichTargetId =
    linkedId && idMap.has(linkedId) ? linkedId : root?.id ?? null;

  const evalAttrs: Array<[string, string | number]> = [];
  if (cfg.exportScores) {
    evalAttrs.push(
      ...buildEvalScoreLogAttrs({
        name: payload.name,
        value: payload.value,
        comment: payload.comment,
        source: payload.source,
        observationId: payload.observationId,
      }),
    );
  }
  if (cfg.exportCost && hasCostUsd(payload.costUsd)) {
    if (!cfg.exportScores) {
      evalAttrs.push(["event.name", "langfuse.cost"]);
    }
    evalAttrs.push(["langfuse_cost_usd", payload.costUsd]);
  }

  // Prefer service.name from observation metadata (same as logs path).
  // Events-table rows already selected it. The legacy list does not, and
  // convertObservation fills {}, so that path still reads one observation.
  let serviceName = SERVICE_UNKNOWN;
  let deploymentEnv = payload.environment?.trim() || undefined;
  const metaSource =
    (enrichTargetId && rows.find((r) => r.id === enrichTargetId)) || root;
  const loadedMetadata = (
    row: ObsRow | undefined,
  ): Record<string, unknown> | null =>
    row?.metadataLoaded ? (row.metadata ?? null) : null;
  let metaForResource = loadedMetadata(metaSource);
  // Resource attributes live on the trace root. A score-linked child may
  // not repeat service.name even when the events list already loaded it.
  if (
    root &&
    metaSource?.id !== root.id &&
    !readResourceAttribute(metaForResource, "service.name")
  ) {
    const rootMetadata = loadedMetadata(root);
    if (rootMetadata) metaForResource = rootMetadata;
  }
  if (!metaSource?.metadataLoaded && metaSource?.id) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- routing wrapper
      const obs = await getObservationById({
        id: metaSource.id,
        projectId: payload.projectId,
        preferredClickhouseService: "ReadOnly",
        ...(payload.traceId ? { traceId: payload.traceId } : {}),
      });
      metaForResource = (obs?.metadata ?? null) as Record<
        string,
        unknown
      > | null;
    } catch {
      metaForResource = null;
    }
  }
  if (metaForResource) {
    serviceName =
      readResourceAttribute(metaForResource, "service.name") ?? serviceName;
    deploymentEnv =
      readResourceAttribute(metaForResource, "deployment.environment") ??
      deploymentEnv;
  }
  const resourceAttrs: Array<[string, string]> = [
    ["service.name", serviceName],
  ];
  if (deploymentEnv) {
    resourceAttrs.push(["deployment.environment", deploymentEnv]);
  }

  const spans: SpanSpec[] = rows
    .filter((r) => r?.id)
    .map((r) => {
      const spanId = idMap.get(r.id)!;
      const parentRaw = r.parentObservationId;
      const parentSpanId =
        parentRaw && idMap.has(parentRaw) ? idMap.get(parentRaw)! : null;
      const start = dateToUnixNano(r.startTime);
      const end = dateToUnixNano(r.endTime ?? r.startTime);
      const attrs: Array<[string, string | number]> = [
        ["langfuse.observation.type", r.type ?? "SPAN"],
      ];
      if (r.id === enrichTargetId) {
        attrs.push(...evalAttrs);
      }
      return {
        traceId: otelTraceId,
        spanId,
        parentSpanId,
        name: r.name?.trim() || r.type || "observation",
        startTimeUnixNano: start,
        endTimeUnixNano: end,
        attrs,
      };
    });

  return { spans, resourceAttrs };
}

function wrapResourceLogsJson(
  logRecords: LogSpec[],
  resourceAttrs: Array<[string, string]>,
) {
  return {
    resourceLogs: [
      {
        resource: {
          attributes: resourceAttrs.map(([k, v]) => attrAny(k, v)),
        },
        scopeLogs: [
          {
            scope: { name: OTLP_EXPORTER_SCOPE },
            logRecords: logRecords.map((r) => {
              const record: Record<string, unknown> = {
                timeUnixNano: nowUnixNano(),
                severityText: "INFO",
                body: { stringValue: r.body },
                attributes: r.attrs.map(([k, v]) => attrAny(k, v)),
              };
              if (r.traceId) record.traceId = toOtelHexId(r.traceId, 16);
              if (r.spanId) record.spanId = toOtelHexId(r.spanId, 8);
              return record;
            }),
          },
        ],
      },
    ],
  };
}

function wrapResourceMetricsJson(
  count: number,
  resourceAttrs: Array<[string, string]>,
) {
  const end = nowUnixNano();
  const start = String(BigInt(end) - 1_000_000n);
  return {
    resourceMetrics: [
      {
        resource: {
          attributes: resourceAttrs.map(([k, v]) => attrAny(k, v)),
        },
        scopeMetrics: [
          {
            scope: { name: OTLP_EXPORTER_SCOPE },
            metrics: [
              {
                name: "langfuse.eval.count",
                sum: {
                  dataPoints: [
                    {
                      asDouble: count,
                      startTimeUnixNano: start,
                      timeUnixNano: end,
                      attributes: [attrAny("kind", "scores")],
                    },
                  ],
                  // DELTA: this export is one evaluation, not a cumulative total.
                  aggregationTemporality: 1,
                  isMonotonic: true,
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

/* ---- Minimal protobuf encoder (OTLP logs/metrics subset) ---- */

function encodeVarint(value: number | bigint): Buffer {
  let n = BigInt(value);
  const out: number[] = [];
  while (n >= 0x80n) {
    out.push(Number(n & 0x7fn) | 0x80);
    n >>= 7n;
  }
  out.push(Number(n));
  return Buffer.from(out);
}

function encodeKey(field: number, wire: number): Buffer {
  return encodeVarint((field << 3) | wire);
}

function encodeDelimited(field: number, payload: Buffer): Buffer {
  return Buffer.concat([
    encodeKey(field, 2),
    encodeVarint(payload.length),
    payload,
  ]);
}

function encodeString(field: number, value: string): Buffer {
  return encodeDelimited(field, Buffer.from(value, "utf8"));
}

function encodeDouble(field: number, value: number): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeDoubleLE(value, 0);
  return Buffer.concat([encodeKey(field, 1), buf]);
}

function encodeFixed64(field: number, value: bigint): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(value);
  return Buffer.concat([encodeKey(field, 1), buf]);
}

function encodeBool(field: number, value: boolean): Buffer {
  return Buffer.concat([encodeKey(field, 0), encodeVarint(value ? 1 : 0)]);
}

function encodeAttr(key: string, value: string | number): Buffer {
  const keyPart = encodeString(1, key);
  const anyPart =
    typeof value === "number"
      ? encodeDouble(4, value)
      : encodeString(1, value);
  return Buffer.concat([keyPart, encodeDelimited(2, anyPart)]);
}

function encodeAttrs(attrs: Array<[string, string | number]>): Buffer {
  return Buffer.concat(
    attrs.map((a) => encodeDelimited(1, encodeAttr(a[0], a[1]))),
  );
}

function encodeHexId(field: number, hex: string | null | undefined): Buffer {
  if (!hex) return Buffer.alloc(0);
  const clean = hex.replace(/[^0-9a-fA-F]/g, "");
  if (clean.length % 2 !== 0) return Buffer.alloc(0);
  return encodeDelimited(field, Buffer.from(clean, "hex"));
}

/** OTLP LogRecord: time=1, severity_text=3, body=5, attributes=6, trace_id=9, span_id=10 */
function encodeLogRecordProto(opts: LogSpec): Buffer {
  const now = BigInt(Date.now()) * 1_000_000n;
  const attrs = Buffer.concat(
    opts.attrs.map((a) => encodeDelimited(6, encodeAttr(a[0], a[1]))),
  );
  return Buffer.concat([
    encodeFixed64(1, now),
    encodeString(3, "INFO"),
    encodeDelimited(5, encodeString(1, opts.body)),
    attrs,
    encodeHexId(9, opts.traceId ? toOtelHexId(opts.traceId, 16) : undefined),
    encodeHexId(10, opts.spanId ? toOtelHexId(opts.spanId, 8) : undefined),
  ]);
}

function encodeResourceLogsProto(
  logOpts: LogSpec[],
  resourceAttrs: Array<[string, string]>,
): Buffer {
  // ExportLogsServiceRequest.resource_logs=1
  //   ResourceLogs.resource=1, scope_logs=2
  //   ScopeLogs.scope=1, log_records=2  ← must be field 2 (not 1).
  // Bug history: encoding log_records as field 1 made collectors parse a
  // LogRecord (starts with fixed64 time_unix_nano, wireType=1) as
  // InstrumentationScope.name (string, wireType=2) →
  // "proto: wrong wireType = 1 for field Name".
  const resource = encodeDelimited(1, encodeAttrs(resourceAttrs));
  const records = Buffer.concat(
    logOpts.map((o) => encodeDelimited(2, encodeLogRecordProto(o))),
  );
  const scope = encodeDelimited(1, encodeString(1, OTLP_EXPORTER_SCOPE));
  const scopeLogs = encodeDelimited(2, Buffer.concat([scope, records]));
  return encodeDelimited(1, Buffer.concat([resource, scopeLogs]));
}

function encodeEvalCountMetricProto(
  count: number,
  resourceAttrs: Array<[string, string]>,
): Buffer {
  const now = BigInt(Date.now()) * 1_000_000n;
  const start = now - 1_000_000n;
  const dpAttrs = encodeDelimited(7, encodeAttr("kind", "scores"));
  // DELTA (aggregation_temporality = 1) with an interval, not a cumulative 1.
  const dp = Buffer.concat([
    dpAttrs,
    encodeFixed64(2, start),
    encodeFixed64(3, now),
    encodeDouble(4, count),
  ]);
  const sum = Buffer.concat([
    encodeDelimited(1, dp),
    Buffer.concat([encodeKey(2, 0), encodeVarint(1)]),
    encodeBool(3, true),
  ]);
  const metric = Buffer.concat([
    encodeString(1, "langfuse.eval.count"),
    encodeDelimited(7, sum),
  ]);
  const scope = encodeDelimited(1, encodeString(1, OTLP_EXPORTER_SCOPE));
  const scopeMetrics = encodeDelimited(
    2,
    Buffer.concat([scope, encodeDelimited(2, metric)]),
  );
  const resource = encodeDelimited(1, encodeAttrs(resourceAttrs));
  return encodeDelimited(1, Buffer.concat([resource, scopeMetrics]));
}

async function decryptHeaders(
  encryptedHeaders: string | null,
): Promise<Record<string, string>> {
  if (!encryptedHeaders) return {};
  try {
    const parsed = JSON.parse(decrypt(encryptedHeaders)) as Record<
      string,
      string
    >;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch (e) {
    logger.warn("otlp-enrichment: failed to decrypt headers", e);
    return {};
  }
}

const OTLP_URL_OPTIONS = { allowedPorts: "any" as const };

function validateOtlpExportUrl(
  url: string,
  whitelist = webhookWhitelistFromEnv(),
): Promise<void> {
  return validateWebhookURL(url, whitelist, OTLP_URL_OPTIONS);
}

async function postOtlp(
  url: string,
  protocol: string,
  headers: Record<string, string>,
  body: Buffer | string,
): Promise<{ ok: boolean; status: number; text: string }> {
  // Must match the web test path (otlpContentType).
  const contentType = otlpContentType(protocol);
  const requestHeaders = { ...headers, "Content-Type": contentType };
  const whitelist = webhookWhitelistFromEnv();
  // Re-validate at send time. Save-time checks miss redirects and DNS changes.
  await validateOtlpExportUrl(url, whitelist);
  const { response } = await fetchWithSecureRedirects(
    url,
    {
      method: "POST",
      headers: requestHeaders,
      body: typeof body === "string" ? body : new Uint8Array(body),
    },
    {
      maxRedirects: 5,
      additionalSensitiveHeaders: Object.keys(requestHeaders).filter(
        (name) => name.toLowerCase() !== "content-type",
      ),
      redirectValidation: {
        validateUrl: validateOtlpExportUrl,
        whitelist,
        logContext: "OTLP Exporter",
      },
    },
  );
  const text = await response.text().catch(() => "");
  return { ok: response.ok, status: response.status, text };
}

async function markOk(projectId: string) {
  await prisma.otlpEnrichmentIntegration.update({
    where: { projectId },
    data: { lastExportAt: new Date(), lastError: null, lastErrorAt: null },
  });
}

async function markError(projectId: string, message: string) {
  try {
    await prisma.otlpEnrichmentIntegration.update({
      where: { projectId },
      data: {
        lastError: message.slice(0, 500),
        lastErrorAt: new Date(),
      },
    });
  } catch {
    /* ignore status write failures */
  }
}

function buildLogSpecs(
  cfg: IntegrationRow,
  payload: OtlpEnrichmentScorePayload,
  rootSpanId: string | null,
): LogSpec[] {
  // Prefer the OTEL root span id when it is available.
  const spanId =
    rootSpanId ??
    (isOtelSpanId(payload.observationId) ? payload.observationId : null);
  const specs: LogSpec[] = [];
  if (cfg.exportScores && cfg.signalLogs) {
    specs.push({
      body: `${payload.name}=${payload.value}`,
      attrs: buildEvalScoreLogAttrs({
        name: payload.name,
        value: payload.value,
        comment: payload.comment,
        source: payload.source,
        observationId: payload.observationId,
      }),
      traceId: payload.traceId,
      spanId,
    });
  }
  if (cfg.exportCost && cfg.signalLogs && hasCostUsd(payload.costUsd)) {
    specs.push({
      body: `cost usd=${payload.costUsd} eval=${payload.name}`,
      attrs: [
        ["event.name", "langfuse.cost"],
        ["langfuse_cost_usd", payload.costUsd],
        ["langfuse_eval_name", payload.name],
        ["langfuse_eval_source", payload.source ?? "EVAL"],
      ],
      traceId: payload.traceId,
      spanId,
    });
  }
  return specs;
}

async function exportViaBridge(
  payload: OtlpEnrichmentScorePayload,
  cfg: IntegrationRow,
): Promise<boolean> {
  const bridge = env.OTLP_ENRICHMENT_BRIDGE_URL?.replace(/\/$/, "");
  if (!bridge) return false;
  const subject =
    payload.traceId && payload.observationId
      ? {
          kind: "observation",
          traceId: payload.traceId,
          id: payload.observationId,
        }
      : payload.traceId
        ? { kind: "trace", traceId: payload.traceId }
        : undefined;
  // Same collector target the test path sends to /api/test, plus the score.
  // redirect:manual so a 3xx cannot move the headers to another host.
  const res = await fetch(`${bridge}/v1/score`, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: payload.scoreId,
      projectId: payload.projectId,
      name: payload.name,
      value: payload.value,
      comment: payload.comment ?? "",
      source: payload.source ?? "EVAL",
      subject,
      environment: payload.environment,
      cost_usd:
        payload.emitCost === false ? undefined : (payload.costUsd ?? undefined),
      otlp_endpoint: cfg.otlpEndpoint,
      protocol: cfg.protocol,
      export_scores: cfg.exportScores,
      export_cost: cfg.exportCost,
      signal_logs: cfg.signalLogs,
      signal_metrics: cfg.signalMetrics,
      signal_traces: Boolean(cfg.signalTraces),
      headers_json: cfg.encryptedHeaders
        ? decrypt(cfg.encryptedHeaders)
        : "{}",
    }),
  });
  if (res.status >= 300 && res.status < 400) {
    throw new Error(`bridge redirect blocked (HTTP ${res.status})`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`bridge HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  return true;
}

/** A later signal failed after an earlier one had already accepted the run cost. */
class OtlpPartialExportError extends Error {
  readonly costAccepted: boolean;

  constructor(message: string, costAccepted: boolean) {
    super(message);
    this.name = "OtlpPartialExportError";
    this.costAccepted = costAccepted;
  }
}

function runCostOnLogs(
  cfg: IntegrationRow,
  payload: OtlpEnrichmentScorePayload,
): boolean {
  return Boolean(
    cfg.exportCost && cfg.signalLogs && hasCostUsd(payload.costUsd),
  );
}

function runCostOnTraces(
  cfg: IntegrationRow,
  payload: OtlpEnrichmentScorePayload,
): boolean {
  return Boolean(
    cfg.exportCost && cfg.signalTraces && hasCostUsd(payload.costUsd),
  );
}

/**
 * Metrics and traces run after logs. Any failure here, including a thrown
 * post (network, redirect, URL check), must keep costAccepted. A bare throw
 * makes the bridge and the next score send langfuse_cost_usd again.
 */
async function postLaterSignal(
  label: string,
  costAccepted: boolean,
  send: () => Promise<{ ok: boolean; status: number; text: string }>,
): Promise<void> {
  let result: { ok: boolean; status: number; text: string };
  try {
    result = await send();
  } catch (e) {
    if (e instanceof OtlpPartialExportError) throw e;
    throw new OtlpPartialExportError(
      e instanceof Error ? e.message : `${label} failed`,
      costAccepted,
    );
  }
  if (!result.ok) {
    throw new OtlpPartialExportError(
      `${label} HTTP ${result.status}: ${result.text.slice(0, 200)}`,
      costAccepted,
    );
  }
}

async function exportDirectOtlp(
  cfg: IntegrationRow,
  payload: OtlpEnrichmentScorePayload,
  appCtx?: AppResourceContext,
): Promise<{ costAccepted: boolean }> {
  const headers = await decryptHeaders(cfg.encryptedHeaders);
  const protocol = normalizeOtlpProtocol(cfg.protocol);
  const resolved =
    appCtx ??
    (await resolveAppResourceContext(payload));
  const logSpecs = buildLogSpecs(cfg, payload, resolved.rootSpanId);
  let costAccepted = false;

  // Gate: buildLogSpecs is empty when signalLogs is off (logs-only | all).
  if (logSpecs.length > 0) {
    const body =
      protocol === "http/json"
        ? JSON.stringify(
            wrapResourceLogsJson(logSpecs, resolved.resourceAttrs),
          )
        : encodeResourceLogsProto(logSpecs, resolved.resourceAttrs);
    const result = await postOtlp(
      logsUrl(cfg.otlpEndpoint),
      protocol,
      headers,
      body,
    );
    if (!result.ok) {
      throw new Error(
        `OTLP logs HTTP ${result.status}: ${result.text.slice(0, 200)}`,
      );
    }
    if (runCostOnLogs(cfg, payload)) costAccepted = true;
  }

  if (willExportMetrics(cfg)) {
    const body =
      protocol === "http/json"
        ? JSON.stringify(
            wrapResourceMetricsJson(1, resolved.resourceAttrs),
          )
        : encodeEvalCountMetricProto(1, resolved.resourceAttrs);
    await postLaterSignal("OTLP metrics", costAccepted, () =>
      postOtlp(metricsUrl(cfg.otlpEndpoint), protocol, headers, body),
    );
  }

  // Hub mode: re-export observation tree for evaluated traceId as /v1/traces.
  if (willExportTraces(cfg) && payload.traceId) {
    let tree: Awaited<ReturnType<typeof buildObservationTreeSpans>>;
    try {
      tree = await buildObservationTreeSpans(payload, cfg);
    } catch (e) {
      throw new OtlpPartialExportError(
        e instanceof Error ? e.message : "OTLP traces failed",
        costAccepted,
      );
    }
    if (tree && tree.spans.length > 0) {
      const body =
        protocol === "http/json"
          ? JSON.stringify(
              wrapResourceSpansJson(tree.spans, tree.resourceAttrs),
            )
          : encodeResourceSpansProto(tree.spans, tree.resourceAttrs);
      await postLaterSignal("OTLP traces", costAccepted, () =>
        postOtlp(tracesUrl(cfg.otlpEndpoint), protocol, headers, body),
      );
      if (runCostOnTraces(cfg, payload)) costAccepted = true;
    } else {
      logger.debug(
        "otlp-enrichment: signalTraces on but no observation tree to export",
        { traceId: payload.traceId, projectId: payload.projectId },
      );
    }
  }

  return { costAccepted };
}

export async function exportScoreOtlpEnrichment(
  payload: OtlpEnrichmentScorePayload,
): Promise<{ costEmitted: boolean }> {
  const skipped = { costEmitted: false };
  if (!isMasterEnabled()) return skipped;
  try {
    const cfg = await prisma.otlpEnrichmentIntegration.findUnique({
      where: { projectId: payload.projectId },
    });
    if (!cfg?.enabled) return skipped;
    if (!cfg.exportScores && !cfg.exportCost) return skipped;
    const signalTraces = Boolean(
      (cfg as { signalTraces?: boolean }).signalTraces,
    );
    if (!cfg.signalLogs && !cfg.signalMetrics && !signalTraces) return skipped;
    // A filtered score does not consume the run cost. The caller offers it
    // to the next score.
    if (!matchesExportFilter(payload.name, cfg.filterEvalNames)) return skipped;
    if (!matchesExportFilter(payload.environment, cfg.filterEnvironment)) {
      return skipped;
    }

    const allowCost = payload.emitCost !== false;
    let costUsd =
      allowCost && hasCostUsd(payload.costUsd) ? payload.costUsd : null;
    if (
      allowCost &&
      cfg.exportCost &&
      (cfg.signalLogs || signalTraces) &&
      costUsd == null
    ) {
      costUsd = await resolveCostUsdFromClickhouse(payload);
    }
    const enriched: OtlpEnrichmentScorePayload = {
      ...payload,
      costUsd,
    };

    const cfgWithTraces = { ...cfg, signalTraces };
    const willScore =
      cfg.exportScores &&
      (cfg.signalLogs || cfg.signalMetrics || signalTraces);
    const willCost =
      allowCost &&
      cfg.exportCost &&
      (cfg.signalLogs || signalTraces) &&
      hasCostUsd(enriched.costUsd);
    if (!willScore && !willCost) {
      if (isCostOnlyMetricsConfig({ ...cfg, signalTraces })) {
        const message =
          "Cost export with only the metrics signal sends nothing. Enable scores, or logs or hub-mode traces.";
        if (cfg.lastError !== message) {
          await markError(payload.projectId, message);
        }
      }
      return skipped;
    }

    // Resolve once so logs + metrics share the same app service.name / root span.
    const appCtx = await resolveAppResourceContext(enriched);

    try {
      const direct = await exportDirectOtlp(cfgWithTraces, enriched, appCtx);
      await markOk(payload.projectId);
      // Only a post that actually carried langfuse_cost_usd claims the run.
      // allowCost means the caller offered it; a missing amount or an empty
      // hub tree leaves it for a later score.
      return { costEmitted: direct.costAccepted };
    } catch (directErr) {
      // Logs (or an earlier signal) already handed the collector the run cost.
      // Bridging or the next score would record that USD amount again.
      const costAccepted =
        directErr instanceof OtlpPartialExportError && directErr.costAccepted;
      if (costAccepted) throw directErr;
      logger.warn(
        "otlp-enrichment: direct OTLP failed, trying bridge fallback",
        directErr,
      );
      const bridged = await exportViaBridge(enriched, cfgWithTraces);
      if (bridged) {
        await markOk(payload.projectId);
        const bridgeCarriedCost =
          allowCost &&
          hasCostUsd(enriched.costUsd) &&
          Boolean(cfg.signalLogs || signalTraces);
        return { costEmitted: bridgeCarriedCost };
      }
      throw directErr;
    }
  } catch (e) {
    logger.error("otlp-enrichment export failed", e);
    await markError(
      payload.projectId,
      e instanceof Error ? e.message : "export failed",
    );
    const costAccepted =
      e instanceof OtlpPartialExportError && e.costAccepted;
    return { costEmitted: costAccepted };
  }
}

/** Send a one-shot test log/metric to the configured collector. */
export async function testOtlpEnrichmentConnection(
  projectId: string,
): Promise<{ ok: boolean; message: string }> {
  if (!isMasterEnabled()) {
    return {
      ok: false,
      message:
        "OTLP Exporter disabled (set LANGFUSE_OTLP_EXPORTER_ENABLED or LANGFUSE_OTLP_ENRICHMENT_ENABLED=true)",
    };
  }
  const cfg = await prisma.otlpEnrichmentIntegration.findUnique({
    where: { projectId },
  });
  if (!cfg) {
    return { ok: false, message: "Save the integration before testing" };
  }
  try {
    // Test probe: keep a stable non-app service.name so APM indexes a dedicated
    // data stream; real evals resolve service.name from the GenAI trace.
    await exportDirectOtlp(
      cfg,
      {
        projectId,
        scoreId: "otlp-enrichment-test",
        name: "otlp_enrichment_test",
        value: 1,
        comment: "test connection",
        source: "TEST",
        traceId: "0".repeat(32),
        observationId: "0".repeat(16),
        costUsd: cfg.exportCost ? 0.001 : null,
      },
      {
        resourceAttrs: [["service.name", "langfuse-otlp-enrichment"]],
        rootSpanId: "0".repeat(16),
      },
    );
    await markOk(projectId);
    return { ok: true, message: "OK — direct OTLP to collector" };
  } catch (e) {
    const bridge = env.OTLP_ENRICHMENT_BRIDGE_URL?.replace(/\/$/, "");
    if (!bridge) {
      const msg = e instanceof Error ? e.message : "test failed";
      await markError(projectId, msg);
      return { ok: false, message: msg };
    }
    try {
      const res = await fetch(`${bridge}/api/test`, {
        method: "POST",
        redirect: "manual",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          otlp_endpoint: cfg.otlpEndpoint,
          protocol: cfg.protocol,
          export_scores: cfg.exportScores,
          export_cost: cfg.exportCost,
          signal_logs: cfg.signalLogs,
          signal_metrics: cfg.signalMetrics,
          signal_traces: Boolean(
            (cfg as { signalTraces?: boolean }).signalTraces,
          ),
          headers_json: cfg.encryptedHeaders
            ? decrypt(cfg.encryptedHeaders)
            : "{}",
        }),
      });
      if (res.status >= 300 && res.status < 400) {
        throw new Error(`bridge redirect blocked (HTTP ${res.status})`);
      }
      const json = (await res.json()) as { ok?: boolean; message?: string };
      if (json.ok) {
        await markOk(projectId);
        return { ok: true, message: json.message ?? "OK — via bridge" };
      }
      const msg = json.message ?? `bridge HTTP ${res.status}`;
      await markError(projectId, msg);
      return { ok: false, message: msg };
    } catch (bridgeErr) {
      const msg =
        bridgeErr instanceof Error ? bridgeErr.message : "bridge test failed";
      await markError(projectId, msg);
      return { ok: false, message: msg };
    }
  }
}
