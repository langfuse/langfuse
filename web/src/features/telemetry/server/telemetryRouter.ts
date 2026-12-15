import { env } from "@/src/env.mjs";
import {
  isSelfHostedTelemetryEnabled,
  TELEMETRY_CRON_JOB_NAME,
} from "@/src/features/telemetry";
import {
  authenticatedProcedure,
  createTRPCRouter,
} from "@/src/server/api/trpc";
import { LangfuseNotFoundError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";

export const telemetryRouter = createTRPCRouter({
  /**
   * The id this deployment reports self-hosted telemetry under. The telemetry
   * job generates it on its first run and stores it in `cron_jobs.state`.
   */
  instanceId: authenticatedProcedure.query(async () => {
    if (env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION !== undefined) {
      throw new LangfuseNotFoundError(
        "Instance ids exist only on self-hosted deployments",
      );
    }
    if (!isSelfHostedTelemetryEnabled()) {
      return { status: "telemetry-disabled" as const };
    }
    const job = await prisma.cronJobs.findUnique({
      where: { name: TELEMETRY_CRON_JOB_NAME },
      select: { state: true },
    });
    if (!job?.state) return { status: "not-assigned" as const };
    return { status: "available" as const, instanceId: job.state };
  }),
});
