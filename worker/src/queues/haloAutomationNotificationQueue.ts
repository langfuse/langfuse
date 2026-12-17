import { Processor } from "bullmq";
import {
  HaloAutomationNotificationQueueEventSchema,
  instrumentAsync,
  QueueJobs,
} from "@langfuse/shared/src/server";
import { SpanKind } from "@opentelemetry/api";
import { deliverAutomationNotification } from "../features/in-app-agent/deliverAutomationNotification";

export const haloAutomationNotificationQueueProcessor: Processor = async (
  job,
) => {
  if (job.name !== QueueJobs.HaloAutomationNotificationJob) return;
  return await instrumentAsync(
    {
      name: "process halo automation notification",
      startNewTrace: true,
      spanKind: SpanKind.CONSUMER,
    },
    async () => {
      const payload = HaloAutomationNotificationQueueEventSchema.parse(
        job.data.payload,
      );
      const maxAttempts = job.opts.attempts ?? 1;
      const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;
      await deliverAutomationNotification({
        projectId: payload.projectId,
        automationRunId: payload.automationRunId,
        isFinalAttempt,
      });
    },
  );
};
