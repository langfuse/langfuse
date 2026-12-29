import type { z } from "zod";
import {
  type EventsDispatchSessionSchema,
  isSessionEvalsProjectEnabled,
} from "@langfuse/shared/src/server";
import { env } from "../../../env";

/**
 * Load experiment: sessions of projects off the session evals allowlist are
 * recorded, read and assembled, and end there. They record this marker instead
 * of rule IDs. The consumer does not check the allowlist, so a real rule ID of
 * such a project would start a real eval.
 */
export const SESSION_EXPERIMENT_MARKER = "__session_dispatch_experiment__";

/**
 * BullMQ priority of a job that holds only experiment sessions. BullMQ runs jobs
 * without a priority first, so trace jobs and real session jobs must not set one.
 */
export const SESSION_EXPERIMENT_JOB_PRIORITY = 10;

/** The marker wins over rule IDs in the same session, so an experiment session never starts an eval. */
export const isExperimentSession = (
  session: Pick<z.infer<typeof EventsDispatchSessionSchema>, "ruleIds">,
): boolean => (session.ruleIds ?? []).includes(SESSION_EXPERIMENT_MARKER);

/** The share of sessions recorded for projects off the allowlist; 0 turns the experiment off. */
export function getSessionExperimentSamplingRate(): number {
  return env.LANGFUSE_EVENTS_DISPATCH_SESSION_SAMPLING_RATE_EXPERIMENTAL;
}

/** Whether the project's sessions can only be recorded for the experiment. */
export function isSessionExperimentProject(projectId: string): boolean {
  return !isSessionEvalsProjectEnabled(projectId);
}
