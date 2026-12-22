import {
  getSessionEvalsProcessingSampling,
  logger,
  recordIncrement,
} from "@langfuse/shared/src/server";
import {
  getDeterministicSamplingValue,
  shouldSampleEvaluation,
} from "../evaluation/deterministicSampling";
import { isEventsDispatchEnabled } from "../eventsDispatch/config";
import type { SessionSpanActivity } from "./sessionRecording";

const MAX_SESSION_ID_LENGTH = 200;

/** The share of the project's sessions admitted to session recording. */
export async function resolveSessionDispatchSamplingRate(
  projectId: string,
): Promise<number> {
  if (!isEventsDispatchEnabled()) return 0;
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

/** Admission and every session rule sample on this value, so rule samples stay within admitted sessions. */
export function getSessionSamplingValue(
  projectId: string,
  sessionId: string,
): number {
  return getDeterministicSamplingValue(JSON.stringify([projectId, sessionId]));
}

export function isSessionDispatchSampled(
  projectId: string,
  sessionId: string | null | undefined,
  samplingRate: number,
): boolean {
  if (samplingRate <= 0 || typeof sessionId !== "string" || !sessionId) {
    return false;
  }
  if (sessionId.length > MAX_SESSION_ID_LENGTH) return false;
  return shouldSampleEvaluation({
    samplingValue: getSessionSamplingValue(projectId, sessionId),
    samplingRate,
  });
}

/** The span's session activity when its session is admitted, before rule matching. */
export function sessionDispatchActivity({
  projectId,
  sessionId,
  spanStartTimeISO,
  samplingRate,
}: {
  projectId: string;
  sessionId: string | null | undefined;
  spanStartTimeISO: string;
  samplingRate: number;
}): Omit<SessionSpanActivity, "ruleIds"> | undefined {
  if (samplingRate <= 0 || typeof sessionId !== "string" || !sessionId) {
    return undefined;
  }
  if (sessionId.length > MAX_SESSION_ID_LENGTH) {
    recordIncrement("langfuse.session_dispatch.skipped_spans", 1, {
      reason: "session_id_too_long",
    });
    return undefined;
  }
  return isSessionDispatchSampled(projectId, sessionId, samplingRate)
    ? { sessionId, spanStartTimeISO }
    : undefined;
}
