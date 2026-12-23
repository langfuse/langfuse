import { Processor } from "bullmq";
import { logger, QueueJobs } from "@langfuse/shared/src/server";
import { deleteExpiredOAuthRows } from "../features/oauth-cleanup";

export const oauthCleanupProcessor: Processor = async (job) => {
  if (job.name !== QueueJobs.OAuthCleanupJob) return;
  const deleted = await deleteExpiredOAuthRows();
  logger.info("Deleted expired OAuth rows", deleted);
};
