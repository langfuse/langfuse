import * as z from "zod";

import { getProjectUsageBreakdown } from "@langfuse/shared/src/server";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedProjectProcedure,
} from "@/src/server/api/trpc";
import { USAGE_BREAKDOWN_MAX_RANGE_MS } from "@/src/features/organization-usage/constants/usageBreakdown";
import { env } from "@/src/env.mjs";

export const projectUsageRouter = createTRPCRouter({
  breakdown: protectedProjectProcedure
    .input(
      z
        .object({
          projectId: z.string(),
          from: z.date(),
          to: z.date(),
          topNamesLimit: z.number().int().min(1).max(50).default(20),
        })
        .refine((input) => input.from < input.to, {
          message: "from must be before to",
        })
        .refine(
          (input) =>
            input.to.getTime() - input.from.getTime() <=
            USAGE_BREAKDOWN_MAX_RANGE_MS,
          { message: "Time range must not exceed one year" },
        ),
    )
    .query(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        projectId: input.projectId,
        scope: "metrics:read",
        session: ctx.session,
      });

      return await getProjectUsageBreakdown({
        projectId: input.projectId,
        from: input.from,
        to: input.to,
        topNamesLimit: input.topNamesLimit,
        writeMode: env.LANGFUSE_MIGRATION_V4_WRITE_MODE,
      });
    }),
});
