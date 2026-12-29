import {
  getSessionEvalsProcessingSampling,
  logger,
  recordIncrement,
} from "@langfuse/shared/src/server";
import { isDispatchSampled } from "../../evaluation/deterministicSampling";
import { isEventsDispatchEnabled } from "../config";
import {
  getSessionExperimentSamplingRate,
  isSessionExperimentDeployment,
} from "./experiment";
import type { SessionSpanActivity } from "./recording";

const MAX_SESSION_ID_LENGTH = 200;

/**
 * The share of the project's sessions admitted to session recording: the largest
 * rate of its session rules, or the experiment's rate while session evals are off.
 */
export async function resolveSessionDispatchSamplingRate(
  projectId: string,
): Promise<number> {
  if (!isEventsDispatchEnabled()) return 0;
  if (isSessionExperimentDeployment())
    return getSessionExperimentSamplingRate();
  try {
    return await getSessionEvalsProcessingSampling(projectId);
  } catch (error) {
    // Fail closed: admitting on error would record every session of the project.
    recordIncrement("langfuse.session_dispatch.gate_failures", 1);
    logger.warn(
      "Failed to read session evals processing state, skipping session recording",
      { projectId, error },
    );
    return 0;
  }
}

export function isSessionDispatchSampled(
  sessionId: string | null | undefined,
  samplingRate: number,
): boolean {
  if (samplingRate <= 0 || typeof sessionId !== "string" || !sessionId) {
    return false;
  }
  if (sessionId.length > MAX_SESSION_ID_LENGTH) return false;
  return isDispatchSampled(sessionId, samplingRate);
}

/** The span's session activity when its session is admitted, before rule matching. */
export function sessionDispatchActivity({
  sessionId,
  spanStartTimeISO,
  samplingRate,
}: {
  sessionId: string | null | undefined;
  spanStartTimeISO: string;
  samplingRate: number;
}): Omit<SessionSpanActivity, "ruleIds" | "serializedEventBytes"> | undefined {
  if (samplingRate <= 0 || typeof sessionId !== "string" || !sessionId) {
    return undefined;
  }
  if (sessionId.length > MAX_SESSION_ID_LENGTH) {
    recordIncrement("langfuse.session_dispatch.skipped_spans", 1, {
      reason: "session_id_too_long",
    });
    return undefined;
  }
  return isSessionDispatchSampled(sessionId, samplingRate)
    ? { sessionId, spanStartTimeISO }
    : undefined;
}
