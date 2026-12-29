import crypto from "node:crypto";
import { logger } from "../logger";
import { recordIncrement } from "../instrumentation";
import { env } from "../../env";
import { getOtelIdRejectionReason, parseOtelId } from "../otel/utils";
import type { ResourceSpan } from "../otel/OtelIngestionProcessor";
import { IngestionEventType } from "./types";

export function isTraceIdInSample(params: {
  projectId: string | null;
  event: IngestionEventType;
}): { isSampled: boolean; isSamplingConfigured: boolean } {
  const { projectId, event } = params;

  const sampledProjects = env.LANGFUSE_INGESTION_PROCESSING_SAMPLED_PROJECTS;

  if (!projectId || !sampledProjects.has(projectId))
    return { isSampled: true, isSamplingConfigured: false };

  const sampleRate = sampledProjects.get(projectId);
  if (sampleRate === undefined)
    return { isSampled: true, isSamplingConfigured: true };

  const traceId = parseTraceId(event);
  if (!traceId) return { isSampled: true, isSamplingConfigured: true };

  return {
    isSampled: isInSample(traceId, sampleRate),
    isSamplingConfigured: true,
  };
}

/** Whether LANGFUSE_INGESTION_PROCESSING_SAMPLED_PROJECTS lists the project. */
export function isSamplingConfigured(projectId: string): boolean {
  return env.LANGFUSE_INGESTION_PROCESSING_SAMPLED_PROJECTS.has(projectId);
}

/**
 * Removes the spans of traces that the project's sample rate leaves out. The
 * decision per trace is the same as in isTraceIdInSample, so a trace is kept or
 * dropped as a whole, also when its spans arrive in different batches.
 */
export function sampleResourceSpans(params: {
  projectId: string;
  resourceSpans: ResourceSpan[];
}): ResourceSpan[] {
  const { projectId, resourceSpans } = params;

  const sampleRate =
    env.LANGFUSE_INGESTION_PROCESSING_SAMPLED_PROJECTS.get(projectId);
  if (sampleRate === undefined || !Array.isArray(resourceSpans))
    return resourceSpans;

  const decisions = new Map<string, boolean>();
  const isSpanInSample = (span: { traceId?: unknown } | null | undefined) => {
    // Keep a span without a usable trace ID, as isTraceIdInSample does
    if (getOtelIdRejectionReason(span?.traceId) !== null) return true;

    const traceId = parseOtelId(span?.traceId);
    if (!traceId) return true;

    let isSampled = decisions.get(traceId);
    if (isSampled === undefined) {
      isSampled = isInSample(traceId, sampleRate);
      decisions.set(traceId, isSampled);
    }
    return isSampled;
  };

  let sampledIn = 0;
  let sampledOut = 0;
  const sampled = resourceSpans.map((resourceSpan) => {
    if (!Array.isArray(resourceSpan?.scopeSpans)) return resourceSpan;

    return {
      ...resourceSpan,
      scopeSpans: resourceSpan.scopeSpans.map((scopeSpan) => {
        if (!Array.isArray(scopeSpan?.spans)) return scopeSpan;

        const spans = scopeSpan.spans.filter(isSpanInSample);
        sampledIn += spans.length;
        sampledOut += scopeSpan.spans.length - spans.length;
        return { ...scopeSpan, spans };
      }),
    };
  });

  if (sampledOut > 0) {
    recordIncrement("langfuse.ingestion.sampling", sampledOut, {
      projectId,
      sampling_decision: "out",
    });
  }
  if (sampledIn > 0) {
    recordIncrement("langfuse.ingestion.sampling", sampledIn, {
      projectId,
      sampling_decision: "in",
    });
  }

  return sampled;
}

function isInSample(traceId: string, sampleRate: number) {
  if (sampleRate < 0 || sampleRate > 1) {
    logger.error(`Invalid sample rate ${sampleRate}`);

    // Be conservative and keep the trace ID in sample for invalid configs
    return true;
  }

  if (sampleRate === 0) return false;
  if (sampleRate === 1) return true;

  // Create SHA-256 hash of the input
  const hash = crypto.createHash("sha256").update(traceId).digest("hex");

  // Take first 8 characters and convert to integer
  // Equivalent to 4 bytes, 32 bit integer
  const hashInt = parseInt(hash.substring(0, 8), 16);

  // Convert to a value between 0 and 1 by dividing by largest integer
  const normalizedHash = hashInt / 0xffffffff;

  // Return true if normalized hash is less than sample rate
  return normalizedHash < sampleRate;
}

function parseTraceId(event: IngestionEventType): string | null | undefined {
  if (event.type === "trace-create") return event.body.id;

  return "traceId" in event.body ? event.body.traceId : null;
}
