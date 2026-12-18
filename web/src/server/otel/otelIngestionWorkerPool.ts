import PQueue from "p-queue";

import { createWorkerTask } from "@/src/server/createWorkerTask";
import type {
  OtelIngestionWorkerRequest,
  OtelIngestionWorkerResult,
} from "./otelIngestionWorker";

const MAX_WORKER_QUEUE_DEPTH = 2;

let workerPreloadPromise: Promise<void> | undefined;
const workerQueue = new PQueue({ concurrency: 1 });

export const dispatchOtelIngestionWorkerTask = createWorkerTask<
  OtelIngestionWorkerRequest,
  OtelIngestionWorkerResult
>("otelIngestionWorker.js", 0);

/**
 * Owns admission for both shadow and real worker ingestion. The task must cover
 * the complete request lifecycle so a waiting request stays paused and unread.
 */
export function tryScheduleOtelIngestionWorkerLifecycle(
  task: (signal?: AbortSignal) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> | undefined {
  if (workerQueue.pending + workerQueue.size >= MAX_WORKER_QUEUE_DEPTH) {
    return undefined;
  }

  return workerQueue.add(
    async ({ signal: queueSignal }) => task(queueSignal),
    signal ? { signal } : undefined,
  );
}

async function runWorkerPreload(): Promise<void> {
  const result = await dispatchOtelIngestionWorkerTask({ type: "warmup" });
  if (result.kind !== "warmup") {
    throw new Error(
      "OTel ingestion worker did not report ready during warm-up",
    );
  }
}

export function preloadOtelIngestionWorker(): Promise<void> {
  if (!workerPreloadPromise) {
    workerPreloadPromise = runWorkerPreload();
  }
  return workerPreloadPromise;
}
