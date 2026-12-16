import { z } from "zod";
import { TRPCError } from "@trpc/server";
import {
  getBillingCycleStart,
  getProjectUsageBreakdown,
} from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import {
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { USAGE_BREAKDOWN_MAX_RANGE_MS } from "@/src/features/organization-usage/constants/usageBreakdown";

export const projectUsageRouter = createTRPCRouter({
  breakdown: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        from: z.date().optional(),
        to: z.date().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: input.projectId,
        scope: "metrics:read",
      });

      if (env.LANGFUSE_PROJECT_USAGE_BREAKDOWN_ENABLED !== "true") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Project usage breakdown is not enabled",
        });
      }

      if (env.LANGFUSE_MIGRATION_V4_WRITE_MODE === "legacy") {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Project usage breakdown requires v4 write mode (dual or events_only)",
        });
      }

      let from = input.from;
      let to = input.to;

      if (!from || !to) {
        const project = await ctx.prisma.project.findUnique({
          where: { id: input.projectId },
          select: { organization: true },
        });
        if (!project) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Project not found",
          });
        }
        const now = new Date();
        from = getBillingCycleStart(project.organization, now);
        to = now;
      }

      const spanMs = to.getTime() - from.getTime();
      if (spanMs <= 0) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "`from` must be before `to`",
        });
      }
      if (spanMs > USAGE_BREAKDOWN_MAX_RANGE_MS) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Time range cannot exceed 1 year",
        });
      }

      return getProjectUsageBreakdown({
        projectId: input.projectId,
        from,
        to,
        writeMode: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
      });
    }),
});
