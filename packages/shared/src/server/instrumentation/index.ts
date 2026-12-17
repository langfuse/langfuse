/* eslint-disable no-nested-ternary, @typescript-eslint/no-use-before-define */
import {
  CloudWatchClient,
  PutMetricDataCommand,
} from "@aws-sdk/client-cloudwatch";
import * as opentelemetry from "@opentelemetry/api";
import type * as DdTrace from "dd-trace";
import { env } from "../../env";
import { logger } from "../logger";
import { getProjectSize } from "../projectSize";
import { CLICKHOUSE_ROUTE_CONTEXT_KEY } from "../clickhouse/queryTags";

export type TCarrier = {
  traceparent?: string;
  tracestate?: string;
};

export type SpanCtx = {
  name: string;
  spanKind?: opentelemetry.SpanKind; // https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/trace/api.md#spankind
  rootSpan?: boolean; // https://github.com/open-telemetry/opentelemetry-specification/blob/main/specification/overview.md#traces
  traceScope?: string;
  traceContext?: TCarrier;
  startNewTrace?: boolean; // Start a new trace, severing any parent trace relationships
};

type AsyncCallbackFn<T> = (span: opentelemetry.Span) => Promise<T>;

/** instrumentAsync runs an async callback inside a fresh OTel span. */
export async function instrumentAsync<T>(
  ctx: SpanCtx,
  callback: AsyncCallbackFn<T>,
): Promise<T> {
  const activeContext = ctx.startNewTrace
    ? newTraceRootContext()
    : ctx.traceContext
      ? opentelemetry.propagation.extract(
          opentelemetry.context.active(),
          ctx.traceContext,
        )
      : opentelemetry.context.active();

  return getTracer(ctx.traceScope ?? callback.name).startActiveSpan(
    ctx.name,
    {
      root: ctx.startNewTrace || (!ctx.traceContext && ctx.rootSpan),
      kind: ctx.spanKind,
    },
    activeContext,
    async (span) => {
      const baggage = opentelemetry.propagation.getBaggage(
        opentelemetry.context.active(),
      );
      if (baggage) {
        baggage
          .getAllEntries()
          .forEach(([k, v]) => span.setAttribute(k, v.value));
      }
      try {
        const result = await callback(span);
        span.end();
        return result;
      } catch (ex) {
        traceException(ex as opentelemetry.Exception, span);
        span.end();
        throw ex;
      }
    },
  );
}

/**
 * Severs the parent trace but carries baggage and the ClickHouse route onto the
 * new root, so queries in the new trace keep their attribution.
 */
const newTraceRootContext = () => {
  const active = opentelemetry.context.active();
  const root = opentelemetry.propagation.setBaggage(
    opentelemetry.ROOT_CONTEXT,
    opentelemetry.propagation.getBaggage(active) ??
      opentelemetry.propagation.createBaggage(),
  );
  const route = active.getValue(CLICKHOUSE_ROUTE_CONTEXT_KEY);
  const withRoute =
    route === undefined
      ? root
      : root.setValue(CLICKHOUSE_ROUTE_CONTEXT_KEY, route);
  return active.getValue(SHADOW_RUN_CONTEXT_KEY) === true
    ? withRoute.setValue(SHADOW_RUN_CONTEXT_KEY, true)
    : withRoute;
};

type SyncCallbackFn<T> = (span: opentelemetry.Span) => T;

/** instrumentSync runs a callback inside a fresh OTel span. */
export function instrumentSync<T>(
  ctx: SpanCtx,
  callback: SyncCallbackFn<T>,
): T {
  const activeContext = ctx.startNewTrace
    ? newTraceRootContext()
    : ctx.traceContext
      ? opentelemetry.propagation.extract(
          opentelemetry.context.active(),
          ctx.traceContext,
        )
      : opentelemetry.context.active();

  return getTracer(ctx.traceScope ?? callback.name).startActiveSpan(
    ctx.name,
    {
      root: ctx.startNewTrace || (!ctx.traceContext && ctx.rootSpan),
      kind: ctx.spanKind,
    },
    activeContext,
    (span) => {
      const baggage = opentelemetry.propagation.getBaggage(
        opentelemetry.context.active(),
      );
      if (baggage) {
        baggage
          .getAllEntries()
          .forEach(([k, v]) => span.setAttribute(k, v.value));
      }
      try {
        const result = callback(span);
        span.end();
        return result;
      } catch (ex) {
        traceException(ex as opentelemetry.Exception, span);
        span.end();
        throw ex;
      }
    },
  );
}

export const getCurrentSpan = () => opentelemetry.trace.getActiveSpan();

/** withoutBaggage runs fn with the active context's baggage removed. */
export function withoutBaggage<T>(fn: () => T): T {
  return opentelemetry.context.with(
    opentelemetry.propagation.deleteBaggage(opentelemetry.context.active()),
    fn,
  );
}

/** fetchWithoutBaggage runs globalThis.fetch with the active context's baggage removed. */
export const fetchWithoutBaggage: typeof fetch = (input, init) =>
  withoutBaggage(() => globalThis.fetch(input, init));

export const getActiveTraceId = () => {
  const span = opentelemetry.trace.getActiveSpan();
  // Only return a trace id for sampled/recording spans. An unsampled span still
  // carries a valid traceId in its context but is never exported, so that id
  // would resolve to nothing in the tracing backend.
  return span?.isRecording() ? span.spanContext().traceId : undefined;
};

export const addTagsToCurrentSpan = (
  attributes: Parameters<opentelemetry.Span["setAttributes"]>[0],
) => {
  getCurrentSpan()?.setAttributes(attributes);
};

export const traceException = (
  ex: unknown,
  span?: opentelemetry.Span,
  code?: string,
) => {
  const activeSpan = span ?? getCurrentSpan();

  if (!activeSpan) {
    return;
  }

  const exception = {
    code: code,
    message:
      ex instanceof Error
        ? ex.message
        : typeof ex === "object" && ex !== null && "message" in ex
          ? JSON.stringify(ex.message)
          : JSON.stringify(ex),
    name:
      ex instanceof Error
        ? ex.name
        : typeof ex === "object" && ex !== null && "name" in ex
          ? JSON.stringify(ex.name)
          : "Error",
    stack:
      ex instanceof Error
        ? JSON.stringify(ex.stack)
        : typeof ex === "object" && ex !== null && "stack" in ex
          ? JSON.stringify(ex.stack)
          : undefined,
  };

  // adds an otel event
  activeSpan.recordException(exception);

  //adds tags for datadog error tracking
  activeSpan.setAttributes({
    "error.stack": exception.stack,
    "error.message": exception.message,
    "error.type": exception.name,
  });

  activeSpan.setStatus({
    code: opentelemetry.SpanStatusCode.ERROR,
    message: exception.message,
  });
};

export const addUserToSpan = (
  attributes: {
    userId?: string;
    projectId?: string;
    orgId?: string;
    plan?: string;
    apiKeyId?: string;
    publicKey?: string;
  },
  span?: opentelemetry.Span,
) => {
  const currentSpan = getCurrentSpan();
  const activeSpan = span ?? currentSpan;

  if (!activeSpan) {
    return;
  }

  const setSpanAttribute = (key: string, value: string) => {
    activeSpan.setAttribute(key, value);
    if (currentSpan && currentSpan !== activeSpan) {
      currentSpan.setAttribute(key, value);
    }
  };

  const ctx = opentelemetry.context.active();
  let baggage =
    opentelemetry.propagation.getBaggage(ctx) ??
    opentelemetry.propagation.createBaggage();

  if (attributes.userId) {
    baggage = baggage.setEntry("user.id", {
      value: attributes.userId,
    });
    setSpanAttribute("user.id", attributes.userId);
  }
  if (attributes.projectId) {
    baggage = baggage.setEntry("langfuse.project.id", {
      value: attributes.projectId,
    });
    setSpanAttribute("langfuse.project.id", attributes.projectId);
    const projectSize = getProjectSize(attributes.projectId);
    baggage = baggage.setEntry("langfuse.project.size", { value: projectSize });
    setSpanAttribute("langfuse.project.size", projectSize);
  }
  if (attributes.orgId) {
    baggage = baggage.setEntry("langfuse.org.id", {
      value: attributes.orgId,
    });
    setSpanAttribute("langfuse.org.id", attributes.orgId);
  }
  if (attributes.plan) {
    baggage = baggage.setEntry("langfuse.org.plan", {
      value: attributes.plan,
    });
    setSpanAttribute("langfuse.org.plan", attributes.plan);
  }
  if (attributes.apiKeyId) {
    baggage = baggage.setEntry("langfuse.api_key.id", {
      value: attributes.apiKeyId,
    });
    setSpanAttribute("langfuse.api_key.id", attributes.apiKeyId);
  }
  if (attributes.publicKey) {
    baggage = baggage.setEntry("langfuse.api_key.public_key", {
      value: attributes.publicKey,
    });
    setSpanAttribute("langfuse.api_key.public_key", attributes.publicKey);
  }

  return opentelemetry.propagation.setBaggage(ctx, baggage);
};

export const getTracer = (name: string) => opentelemetry.trace.getTracer(name);

const cloudWatchClient = new CloudWatchClient();
let lastFlushTime = 0;
let metricCache: Record<string, number> = {};

// Caches metrics and flushes them on schedule
const sendCloudWatchMetric = (key: string, value: number, replace: boolean) => {
  // Store the latest value for each metric key. If replace is false (e.g. for increments) we add the value to the existing value.
  metricCache[key] = replace ? value : (metricCache[key] || 0) + value;

  const currentTime = Date.now();
  const flushInterval = 30 * 1000; // 30 seconds

  // Check if it's time to flush the metrics
  if (currentTime - lastFlushTime >= flushInterval) {
    flushMetricsToCloudWatch();
  }
};

// Flush all cached metrics in a single API call
export const flushMetricsToCloudWatch = () => {
  if (Object.keys(metricCache).length === 0) return;

  lastFlushTime = Date.now();

  const metricData = Object.entries(metricCache).map(([key, value]) => ({
    MetricName: key,
    Value: value,
  }));

  // Clear the cache after preparing the metrics
  metricCache = {};

  cloudWatchClient
    .send(
      new PutMetricDataCommand({
        Namespace: "Langfuse",
        MetricData: metricData,
      }),
    )
    .catch((error) => {
      logger.warn("Failed to send metrics to CloudWatch", error);
    });
};

// Metrics ending with these suffixes have their tags flattened into the
// CloudWatch metric name (excluding CW_UNFLATTENED_TAGS). Other metrics are
// unaffected.
const CW_TAG_FLATTENED_SUFFIXES = [".depth", ".rate", ".dlq_oldest_age"];
// "reason" and "attempt" are Datadog-only breakdowns; flattening them would
// rename existing CloudWatch series.
const CW_UNFLATTENED_TAGS = new Set(["unit", "reason", "attempt"]);

function buildCloudWatchKey(
  stat: string,
  tags?: { [tag: string]: string | number },
): string {
  if (!tags || !CW_TAG_FLATTENED_SUFFIXES.some((s) => stat.endsWith(s))) {
    return stat;
  }
  const suffix = Object.entries(tags)
    .filter(([k]) => !CW_UNFLATTENED_TAGS.has(k))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}_${v}`)
    .join(".");
  return suffix ? `${stat}.${suffix}` : stat;
}

const SHADOW_RUN_CONTEXT_KEY = opentelemetry.createContextKey(
  "langfuse.shadow_run",
);

/**
 * A context for work that repeats production processing for comparison.
 * Metrics recorded under it are named `langfuse.shadow.*`, so production
 * series do not include them. The name follows a context value, which request
 * headers and queue jobs cannot set; the baggage entry only marks log lines
 * and spans.
 */
export const shadowRunContext = (
  name: string,
  parent: opentelemetry.Context = opentelemetry.ROOT_CONTEXT,
): opentelemetry.Context =>
  opentelemetry.propagation
    .setBaggage(
      parent,
      (
        opentelemetry.propagation.getBaggage(parent) ??
        opentelemetry.propagation.createBaggage()
      ).setEntry("langfuse.shadow_run", { value: name }),
    )
    .setValue(SHADOW_RUN_CONTEXT_KEY, true);

const metricName = (stat: string): string =>
  opentelemetry.context.active().getValue(SHADOW_RUN_CONTEXT_KEY) === true
    ? `langfuse.shadow.${stat.replace(/^langfuse\./, "")}`
    : stat;

// Loading dd-trace takes ~0.5s. Web and worker load it at startup anyway, but
// every other importer of this barrel (e.g. each isolated test process) would
// pay for it, so require it on first use. Keep the module, not `dogstatsd`:
// `init()` replaces the noop client.
let ddTrace: typeof DdTrace | undefined;
const dogstatsd = () => {
  if (!ddTrace) {
    ddTrace = require("dd-trace") as typeof DdTrace;
  }
  return ddTrace.dogstatsd;
};

export const recordGauge = (
  stat: string,
  value?: number | undefined,
  tags?:
    | {
        [tag: string]: string | number;
      }
    | undefined,
) => {
  const name = metricName(stat);
  if (env.ENABLE_AWS_CLOUDWATCH_METRIC_PUBLISHING === "true") {
    sendCloudWatchMetric(buildCloudWatchKey(name, tags), value ?? 0, true);
  }
  dogstatsd().gauge(name, value, tags);
};

export const recordIncrement = (
  stat: string,
  value?: number | undefined,
  tags?: { [tag: string]: string | number } | undefined,
) => {
  const name = metricName(stat);
  if (env.ENABLE_AWS_CLOUDWATCH_METRIC_PUBLISHING === "true") {
    sendCloudWatchMetric(buildCloudWatchKey(name, tags), value ?? 1, false);
  }
  dogstatsd().increment(name, value, tags);
};

export const recordHistogram = (
  stat: string,
  value?: number | undefined,
  tags?: { [tag: string]: string | number } | undefined,
) => {
  dogstatsd().histogram(metricName(stat), value, tags);
};

export const recordDistribution = (
  stat: string,
  value?: number | undefined,
  tags?: { [tag: string]: string | number } | undefined,
) => {
  dogstatsd().distribution(metricName(stat), value, tags);
};

/**
 * Converts a queue name to the matching datadog metric name.
 * Consumer only needs to append the relevant suffix.
 *
 * Example: `legacy-ingestion-queue` -> `langfuse.queue.legacy_ingestion`
 */
export const convertQueueNameToMetricName = (queueName: string): string => {
  return (
    "langfuse.queue." + queueName.replace(/-/g, "_").replace(/_queue$/, "")
  );
};
