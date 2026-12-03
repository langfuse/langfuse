// Per-process registry and shutdown AbortController for running Topics update
// jobs, mirroring blob storage's graceful shutdown requeue pattern.

import { logger } from "@langfuse/shared/src/server";
import { WORKER_HOST_ID } from "../../utils/hostId";

export class TopicsUpdateShutdownError extends Error {
  constructor(message = "Topics update aborted by worker shutdown (SIGTERM)") {
    super(message);
    this.name = "TopicsUpdateShutdownError";
  }
}

export const isTopicsUpdateShutdownError = (error: unknown): boolean =>
  error instanceof TopicsUpdateShutdownError ||
  (error instanceof Error && error.name === "TopicsUpdateShutdownError");

type InFlightTopicsUpdate = {
  jobId: string | undefined;
  projectId: string;
  jobName: string;
  targetId: string;
  startedAt: number;
};

const inFlightUpdates = new Map<symbol, InFlightTopicsUpdate>();

export const registerInFlightTopicsUpdate = (
  entry: InFlightTopicsUpdate,
): symbol => {
  const handle = Symbol(`${entry.projectId}:${entry.targetId}`);
  inFlightUpdates.set(handle, entry);
  return handle;
};

export const unregisterInFlightTopicsUpdate = (handle: symbol): void => {
  inFlightUpdates.delete(handle);
};

export const logInFlightTopicsUpdatesOnShutdown = (): void => {
  if (inFlightUpdates.size === 0) return;

  const now = Date.now();
  for (const entry of inFlightUpdates.values()) {
    logger.warn(
      `[TOPICS] Topics update in-flight at shutdown signal on host ${WORKER_HOST_ID}: ` +
        `jobId=${entry.jobId} projectId=${entry.projectId} jobName=${entry.jobName} ` +
        `targetId=${entry.targetId} elapsedMs=${now - entry.startedAt}`,
    );
  }
};

// Aborted once on SIGTERM/SIGINT (never on fatal crashes). Pre-persistence
// refits tear down and re-queue via DelayedError so scale-in does not consume
// an attempt or leave a failed run until the next nightly slot.
let shutdownController = new AbortController();

export const getTopicsUpdateShutdownSignal = (): AbortSignal =>
  shutdownController.signal;

export const abortTopicsUpdatesForShutdown = (): void => {
  shutdownController.abort(new TopicsUpdateShutdownError());
};

/** @internal */
export const resetTopicsUpdateShutdown = (): void => {
  shutdownController = new AbortController();
};
