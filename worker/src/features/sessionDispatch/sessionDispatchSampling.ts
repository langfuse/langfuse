import {
  getSessionEvalsProcessingSampling,
  logger,
  recordIncrement,
  traceException,
} from "@langfuse/shared/src/server";
import { isEventsDispatchEnabled } from "../eventsDispatch/config";
import {
  fetchSessionEvalRules,
  noSessionEvalRules,
  type SessionEvalRules,
} from "./sessionDispatchRules";

/** The session sampling rate and, when sessions are recorded, the rules to match once per batch. */
export async function resolveSessionEvalRules(
  projectId: string,
): Promise<SessionEvalRules> {
  const samplingRate = await resolveSessionDispatchSamplingRate(projectId);
  if (samplingRate === 0) return noSessionEvalRules;
  const rules = await fetchSessionEvalRules(projectId).catch((error) => {
    traceException(error);
    logger.warn(
      `Failed to fetch session eval rules for project ${projectId}`,
      error,
    );
    return [];
  });
  return { samplingRate, rules };
}

async function resolveSessionDispatchSamplingRate(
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
