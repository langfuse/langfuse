import { logger, recordIncrement } from "@langfuse/shared/src/server";
import { isEventsDispatchEnabled } from "../eventsDispatch/config";
import { getSessionEvalsProcessingSampling } from "./sessionEvalsProcessingGate";

/** The share of the project's sessions that ingestion records for session evals. */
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
