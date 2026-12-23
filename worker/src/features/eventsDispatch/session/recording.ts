import {
  getTracingReadinessSettings,
  logger,
  recordIncrement,
} from "@langfuse/shared/src/server";
import { DispatchMaps } from "../readiness";
import { type ActivityRecording, recordActivity } from "../recording";
import { sessionDispatchConfig } from "./config";

const sessionMaps = new DispatchMaps("session-dispatch", sessionDispatchConfig);

export type SessionSpanActivity = {
  sessionId: string;
  spanStartTimeISO: string;
  /** Already filtered and sampled; [] still records activity. */
  ruleIds: readonly string[];
  /** Estimated bytes for dispatch after the writer accepts the post-overflow row. */
  serializedEventBytes: number;
};

export function getSessionDispatchShard(member: string): number {
  return sessionMaps.shard(member);
}

/** @internal */
export function getSessionRecordingTag(shard: number): string {
  return sessionMaps.tag(shard);
}

export function getSessionRecordingKeys(shard: number) {
  return sessionMaps.keys(shard);
}

/** One string key per session with a native TTL; the raw 16-byte session hash keeps the key short. */
export function getSessionRecordingBoundsKey(
  shard: number,
  member: string,
): Buffer {
  return sessionMaps.boundsKey(shard, member);
}

/** The project's session idle time, capped to the pending window minus one dispatch interval. */
async function resolveSessionIdleMs(projectId: string): Promise<number> {
  let sessionIdleMs: number | null = null;
  try {
    ({ sessionIdleMs } = await getTracingReadinessSettings(projectId));
  } catch (error) {
    recordIncrement("langfuse.session_dispatch.idle_time_read_failures", 1);
    logger.warn("Failed to read session idle time, using the default", {
      projectId,
      error,
    });
  }
  return Math.min(
    sessionIdleMs ?? sessionDispatchConfig.defaultIdleMs,
    sessionDispatchConfig.pendingTtlMs -
      sessionDispatchConfig.dispatchIntervalMs,
  );
}

const sessionRecording: ActivityRecording<SessionSpanActivity> = {
  maps: sessionMaps,
  idOf: (span) => span.sessionId,
  resolveIdleMs: resolveSessionIdleMs,
  metrics: {
    eventUpdates: "langfuse.session_dispatch.event_updates",
    serializedEventBytes: "langfuse.session_dispatch.serialized_event_bytes",
    tracked: "langfuse.session_dispatch.tracked_sessions",
    expired: "langfuse.session_dispatch.expired_sessions",
  },
  errors: {
    missingRedis: "Session rule recording requires Redis",
    invalidIdleMs: "Session idle time must be a positive integer",
  },
};

/**
 * Accepted spans of admitted sessions, flushed once per ingestion batch.
 * Merges batch activity into Redis bounds, pending, and due; no resampling.
 */
export function recordSessionActivity(
  projectId: string,
  activity: readonly SessionSpanActivity[],
): Promise<void> {
  return recordActivity(sessionRecording, projectId, activity);
}
