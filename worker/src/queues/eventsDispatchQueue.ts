import { type Job, type Processor } from "bullmq";
import type { z } from "zod";
import {
  EventsDispatchEventSchema,
  EventsDispatchSessionEventSchema,
  getCurrentSpan,
  instrumentAsync,
  logger,
  QueueJobs,
  recordIncrement,
  type QueueName,
  type TQueueJobTypes,
} from "@langfuse/shared/src/server";
import { JOB_MAX_AGE_MS } from "../features/eventsDispatch/trace/routing";
import { processEventsDispatchJob } from "../features/eventsDispatch/trace/consumer";
import { isEventsDispatchEnabled } from "../features/eventsDispatch/config";
import { isFinalBullmqAttempt } from "../features/integrations/bullmqAttempts";

const processTraceDispatchJob: Processor<
  z.infer<typeof EventsDispatchEventSchema>
> = async (job) => {
  // The dispatcher already acknowledged these traces, so nothing retries them.
  const lost = (reason: string) =>
    recordIncrement(
      "langfuse.events_dispatch.trace_outcomes",
      job.data.payload?.traces?.length ?? 0,
      { outcome: "lost", reason },
    );
  const discard = (reason: string) => {
    // BullMQ reads these options after the processor returns, then removes atomically.
    job.opts.removeOnComplete = true;
    recordIncrement("langfuse.events_dispatch.discarded_jobs", 1, { reason });
    lost(`job_${reason}`);
    return { discarded: reason };
  };
  if (!isEventsDispatchEnabled()) return discard("disabled");
  const event = EventsDispatchEventSchema.parse(job.data);
  if (Date.now() - event.timestamp.getTime() >= JOB_MAX_AGE_MS)
    return discard("expired");
  // Each job is its own trace, so a dispatcher run does not collect every per-trace span.
  const workerSpan = getCurrentSpan();
  return instrumentAsync(
    { name: "events-dispatch-job", startNewTrace: true },
    async (span) => {
      span.setAttributes({
        "langfuse.events_dispatch.job_id": job.id ?? event.id,
        "langfuse.events_dispatch.attempt": job.attemptsMade + 1,
      });
      workerSpan?.setAttribute(
        "langfuse.events_dispatch.job_trace_id",
        span.spanContext().traceId,
      );
      try {
        return await processEventsDispatchJob(event);
      } catch (error) {
        if (isFinalBullmqAttempt(job, error)) lost("job_failed");
        throw error;
      }
    },
  );
};

/** Session batches have no consumer yet: validate them and count their sessions as skipped. */
function processSessionDispatchJob(job: Job) {
  const event = EventsDispatchSessionEventSchema.parse(job.data);
  const sessions = event.payload.sessions.length;
  recordIncrement("langfuse.events_dispatch.session_outcomes", sessions, {
    outcome: "skipped",
    reason: "no_consumer",
  });
  logger.debug("Skipped session dispatch job without a session consumer", {
    jobId: job.id ?? event.id,
    sessions,
  });
  return { skipped: sessions };
}

export const eventsDispatchQueueProcessor: Processor<
  TQueueJobTypes[QueueName.EventsDispatch]
> = async (job) => {
  // Session batches share the queue; route them before the trace schema reads the payload.
  if (job.name === QueueJobs.EventsDispatchSessionJob)
    return processSessionDispatchJob(job);
  return processTraceDispatchJob(
    job as Job<z.infer<typeof EventsDispatchEventSchema>>,
  );
};
