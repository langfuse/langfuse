import { Processor } from "bullmq";
import {
  instrumentAsync,
  InAppAgentTaskPollQueueEventSchema,
  QueueJobs,
} from "@langfuse/shared/src/server";
import { SpanKind } from "@opentelemetry/api";

import { pollInAppAgentTask } from "../features/in-app-agent/backgroundTasks";
import {
  enqueueQueuedFollowUpRun,
  getLangfuseMcpUrl,
} from "../features/in-app-agent/executeInAppAgentRun";

export const inAppAgentTaskPollQueueProcessor: Processor = async (job) => {
  if (job.name !== QueueJobs.InAppAgentTaskPollJob) return;
  return await instrumentAsync(
    {
      name: "process in-app-agent task poll",
      startNewTrace: true,
      spanKind: SpanKind.CONSUMER,
    },
    async () => {
      const payload = InAppAgentTaskPollQueueEventSchema.parse(
        job.data.payload,
      );
      await pollInAppAgentTask(payload, {
        mcpUrl: getLangfuseMcpUrl,
        enqueueRun: enqueueQueuedFollowUpRun,
      });
    },
  );
};
