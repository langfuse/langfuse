import {
  EventsDispatchQueue,
  logger,
  recordGauge,
} from "@langfuse/shared/src/server";
import { PeriodicRunner } from "../../../utils/PeriodicRunner";
import { collectMapMemory } from "../readiness";
import { traceMaps } from "./recording";
import { isEventsDispatchEnabled } from "../config";

// Queue metrics describe events-dispatch jobs; map metrics describe the trace-dispatch Redis maps.
const QUEUE_METRIC_PREFIX = "langfuse.events_dispatch";
const MAP_METRIC_PREFIX = "langfuse.trace_dispatch";
const MEMORY_INTERVAL_MS = 60_000;

export class TraceDispatchMetricsRunner extends PeriodicRunner {
  private lastMemorySampleAt: number | null = null;

  constructor() {
    super("trace_dispatch_metrics");
  }

  protected get name(): string {
    return "trace-dispatch-metrics";
  }

  protected get defaultIntervalMs(): number {
    return 30_000;
  }

  protected async execute(): Promise<void> {
    if (!isEventsDispatchEnabled()) return;

    const collections = [
      this.collectQueueDepth(),
      this.collectWaitingHeadAge(),
    ];
    const now = Date.now();
    if (
      this.lastMemorySampleAt === null ||
      now - this.lastMemorySampleAt >= MEMORY_INTERVAL_MS
    ) {
      this.lastMemorySampleAt = now;
      collections.push(
        collectMapMemory(
          traceMaps,
          MAP_METRIC_PREFIX,
          "Trace dispatch metrics require Redis",
        ),
      );
    }

    // Each collection remains useful if another fails. Never replace a failed
    // measurement with zero or leave issued Redis commands unawaited.
    const results = await Promise.allSettled(collections);
    for (const result of results) {
      if (result.status === "rejected") {
        this.markRunFailed(result.reason);
        logger.error("Trace dispatch metrics collection failed", {
          error: result.reason,
        });
      }
    }
  }

  /** Delayed jobs of the dispatcher's target queue; waiting, active, and failed depth are on the generic queue gauge. */
  private async collectQueueDepth(): Promise<void> {
    const queue = EventsDispatchQueue.getInstance();
    if (!queue) throw new Error("Events dispatch queue is unavailable");
    const counts = await queue.getJobCounts("delayed");
    recordGauge(`${QUEUE_METRIC_PREFIX}.queue_depth`, counts.delayed ?? 0, {
      type: "delayed",
      unit: "records",
    });
  }

  private async collectWaitingHeadAge(): Promise<void> {
    const queue = EventsDispatchQueue.getInstance();
    if (!queue) throw new Error("Events dispatch queue is unavailable");
    // BullMQ returns the next FIFO entry in each of waiting and paused. A retry
    // can re-enter behind newer jobs, so this is not the oldest creation time
    // anywhere in the queue. Jobs can disappear between ID and hash reads.
    const ids = await queue.getRanges(["wait", "paused"], 0, 0, true);
    const client = await queue.client;
    const timestamps = await Promise.all(
      ids.map((id) => client.hget(queue.toKey(id), "timestamp")),
    );
    const now = Date.now();
    const ages = timestamps.flatMap((timestamp) =>
      timestamp !== null && Number.isFinite(Number(timestamp))
        ? [now - Number(timestamp)]
        : [],
    );
    recordGauge(
      `${QUEUE_METRIC_PREFIX}.queue_waiting_head_age_ms`,
      Math.max(0, ...ages),
      { unit: "milliseconds" },
    );
  }
}
