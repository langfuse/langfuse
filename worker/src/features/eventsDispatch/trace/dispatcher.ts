import {
  logger,
  QueueJobs,
  recordDistribution,
  recordIncrement,
  EventsDispatchTraceSchema,
} from "@langfuse/shared/src/server";
import { env } from "../../../env";
import {
  type DispatchPlanner,
  type DispatchQueue,
  EventsDispatcher,
  type ExclusionReason,
} from "../dispatcher";
import {
  compareBatchesByOldestDue,
  type PendingTrace,
  prepareLocalityPartials,
  QUERY_BUFFER_MS,
  selectDispatchBatches,
  toLimit,
  type DispatchBatchWeightLimits,
} from "./batchSelection";
import { traceMaps } from "./recording";
import { isEventsDispatchEnabled, eventsDispatchConfig } from "../config";

type DispatchedTrace = PendingTrace["trace"];

export class TraceDispatcher extends EventsDispatcher<
  PendingTrace,
  DispatchedTrace
> {
  constructor() {
    super({
      name: "TraceDispatcher",
      metricName: "trace_dispatcher",
      lockKey: "{trace-dispatch}:dispatcher",
      maps: traceMaps,
      messages: {
        drainTimeout:
          "Trace dispatcher drain timed out after 5 seconds; continuing shutdown",
        missingRedis: "Trace dispatch requires Redis",
      },
      metrics: {
        dispatcherItems: "langfuse.trace_dispatch.dispatcher_traces",
        spanAttributes: {
          fetched: "trace_dispatch.fetched_traces",
          hydrated: "trace_dispatch.hydrated_traces",
          enqueued: "trace_dispatch.enqueued_traces",
        },
        expired: "langfuse.trace_dispatch.expired_traces",
        snapshotSize: "langfuse.trace_dispatch.snapshot_size",
        pending: "langfuse.trace_dispatch.pending_traces",
        ready: "langfuse.trace_dispatch.ready_traces",
        oldestDueAge: "langfuse.trace_dispatch.oldest_due_age_ms",
        skipped: "langfuse.trace_dispatch.skipped_traces",
        excluded: "langfuse.trace_dispatch.excluded_traces",
        reactivated: "langfuse.trace_dispatch.reactivated_traces",
      },
    });
  }

  protected isEnabled(): boolean {
    return isEventsDispatchEnabled();
  }

  protected maxItemBytes(): number {
    return toLimit(eventsDispatchConfig.maxTraceBytes);
  }

  protected parseEntry({
    member,
    projectId,
    id: traceId,
    due,
    state: hydratedState,
  }: {
    member: string;
    projectId: string;
    id: string;
    due: number;
    state: string;
  }): PendingTrace {
    const state = JSON.parse(hydratedState);
    return {
      member,
      due,
      estimates:
        Number.isSafeInteger(state.serializedEventBytes) &&
        state.serializedEventBytes >= 0
          ? { serializedEventBytes: state.serializedEventBytes }
          : undefined,
      trace: EventsDispatchTraceSchema.parse({
        ...state,
        projectId,
        traceId,
      }),
    };
  }

  protected itemOf(entry: PendingTrace): DispatchedTrace {
    return entry.trace;
  }

  protected createPlanner(
    enqueue: (batch: PendingTrace[]) => Promise<void>,
  ): DispatchPlanner<PendingTrace> {
    const batchWeightLimits: DispatchBatchWeightLimits = {
      maxSerializedEventBytes: toLimit(eventsDispatchConfig.maxBatchBytes),
    };
    let localityPartials: PendingTrace[][] = [];
    return {
      dispatchWindow: async (ready) => {
        const carriedTraceCount = localityPartials.reduce(
          (count, batch) => count + batch.length,
          0,
        );
        const selectorInput = [...localityPartials.flat(), ...ready];
        recordDistribution(
          "langfuse.trace_dispatch.candidate_buffer_size",
          ready.length + carriedTraceCount,
        );
        const selectorStartedAt = performance.now();
        const selected = selectDispatchBatches(
          selectorInput,
          env.LANGFUSE_EVENTS_DISPATCH_MAX_BATCH_SIZE,
          batchWeightLimits,
        );
        recordDistribution(
          "langfuse.trace_dispatch.selector_duration_ms",
          performance.now() - selectorStartedAt,
        );

        const fullBatches = selected.filter(
          (batch) =>
            batch.length === env.LANGFUSE_EVENTS_DISPATCH_MAX_BATCH_SIZE,
        );
        const partialBatches = selected.filter(
          (batch) => batch.length < env.LANGFUSE_EVENTS_DISPATCH_MAX_BATCH_SIZE,
        );
        for (const batch of fullBatches) {
          if (this.stopping) return;
          await enqueue(batch);
        }
        await this.extendLockOnProgress();
        if (this.stopping) return;
        const prepared = prepareLocalityPartials(
          partialBatches,
          env.LANGFUSE_EVENTS_DISPATCH_MAX_BATCH_SIZE,
          batchWeightLimits,
        );
        localityPartials = prepared.carry;
        for (const batch of prepared.dispatch) {
          if (this.stopping) return;
          await enqueue(batch);
        }
      },
      finish: async () => {
        for (const batch of localityPartials.toSorted(
          compareBatchesByOldestDue,
        )) {
          if (this.stopping) return;
          await enqueue(batch);
        }
      },
    };
  }

  protected async enqueueJob(
    queue: DispatchQueue,
    id: string,
    traces: DispatchedTrace[],
    batch: PendingTrace[],
  ): Promise<void> {
    await queue.add(
      QueueJobs.EventsDispatchJob,
      {
        id,
        timestamp: new Date(),
        name: QueueJobs.EventsDispatchJob,
        payload: { traces },
      },
      { jobId: id },
    );
    recordDistribution("langfuse.events_dispatch.batch_size", batch.length);
    recordDistribution(
      "langfuse.events_dispatch.batch_project_count",
      new Set(traces.map((trace) => trace.projectId)).size,
    );
    const fill = (() => {
      if (batch.length === 1) {
        return "singleton";
      }
      if (batch.length === env.LANGFUSE_EVENTS_DISPATCH_MAX_BATCH_SIZE) {
        return "full";
      }
      return "partial";
    })();
    recordIncrement("langfuse.events_dispatch.dispatched_batches", 1, {
      fill,
    });
    recordDistribution(
      "langfuse.events_dispatch.event_time_envelope_ms",
      Math.max(...traces.map(({ maxStart }) => maxStart)) -
        Math.min(...traces.map(({ minStart }) => minStart)) +
        2 * QUERY_BUFFER_MS,
    );
    let estimatedSerializedEventBytes = 0;
    let unavailableEstimates = 0;
    for (const entry of batch) {
      if (entry.estimates) {
        estimatedSerializedEventBytes += entry.estimates.serializedEventBytes;
        recordDistribution(
          "langfuse.events_dispatch.estimated_serialized_event_bytes",
          entry.estimates.serializedEventBytes,
          { scope: "trace" },
        );
      } else {
        unavailableEstimates++;
      }
    }
    if (unavailableEstimates === 0) {
      recordDistribution(
        "langfuse.events_dispatch.estimated_serialized_event_bytes",
        estimatedSerializedEventBytes,
        { scope: "batch" },
      );
    } else {
      recordIncrement(
        "langfuse.events_dispatch.estimates_unavailable",
        unavailableEstimates,
        {
          scope: "trace",
        },
      );
      recordIncrement("langfuse.events_dispatch.estimates_unavailable", 1, {
        scope: "batch",
      });
    }
  }

  protected logExclusion(entry: PendingTrace, reason: ExclusionReason): void {
    logger.warn("Trace dispatch excluded trace", {
      projectId: entry.trace.projectId,
      traceId: entry.trace.traceId,
      reason,
      estimatedSerializedEventBytes: entry.estimates?.serializedEventBytes,
      eventTimeEnvelopeMs: entry.trace.maxStart - entry.trace.minStart,
    });
  }
}
