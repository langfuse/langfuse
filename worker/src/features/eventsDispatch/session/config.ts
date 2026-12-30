import { env as sharedEnv } from "@langfuse/shared/src/env";
import { hasSessionEvalsProjects } from "@langfuse/shared/src/server";
import { env } from "../../../env";
import { isEventsDispatchEnabled } from "../config";
import { getSessionExperimentSamplingRate } from "./experiment";

/** Session dispatch runs only while events dispatch is on, for a project on the session evals allowlist or for the load experiment. */
export function isSessionDispatchEnabled(): boolean {
  return (
    isEventsDispatchEnabled() &&
    (hasSessionEvalsProjects() || getSessionExperimentSamplingRate() > 0)
  );
}

// Mutable so tests can shorten windows; production never writes these.
/** The per-session Redis maps and the dispatcher that reads them. */
export const sessionDispatchConfig = {
  /** Changing the count requires draining the maps first. */
  shardCount: sharedEnv.REDIS_CLUSTER_ENABLED === "true" ? 16 : 1,
  /** Idle time for projects without a saved `session_idle_ms`. */
  defaultIdleMs:
    env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION === "DEV"
      ? 2 * 60 * 1000
      : 30 * 60 * 1000,
  /** How long a due session stays pending before cleanup drops it. */
  pendingTtlMs: 2 * 60 * 60 * 1000,
  dispatchIntervalMs: 60_000,
  /** Retention of a session's bounds after its latest activity. */
  boundsTtlMs: 36 * 60 * 60 * 1000,
  maxBatchSize: 20,
  /** A session above half of this budget is sent in a job of its own. */
  maxBatchBytes: 64 * 1024 * 1024,
  /** Larger sessions are acknowledged without dispatch; a read that streams more stops collecting the session's rows. */
  maxSessionBytes: 50 * 1024 * 1024,
  /** A session with more rows stops collecting them during the read and ends as too large. */
  maxSessionRows: 10_000,
};
