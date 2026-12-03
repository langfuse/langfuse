import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  parseAutomationSchedule,
  previewAutomationSchedule,
} from "@langfuse/shared/in-app-agent/server/automationSchedule";
import {
  applyHaloAutomationAction,
  getHaloAutomationHistory,
  getHaloAutomationTranscript,
  haloAutomationActionSchema,
  saveHaloAutomation,
  validateCapabilities,
} from "./automationService";
import {
  createTRPCRouter,
  protectedProjectProcedureWithoutTracing,
} from "@/src/server/api/trpc";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { hasInternalAccess } from "@langfuse/shared";
import {
  haloAutomationCapabilities,
  haloAutomationCapabilitySchema,
} from "@langfuse/shared/in-app-agent/server/mcpPolicy";

const haloAutomationProcedure = protectedProjectProcedureWithoutTracing.use(
  ({ ctx, next }) => {
    if (
      !hasInternalAccess({
        email: ctx.session.user.email,
        isExperimentalFeaturesEnabled:
          ctx.session.environment?.enableExperimentalFeatures === true,
      })
    ) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    return next();
  },
);

const projectInput = z.object({ projectId: z.string() });
const automationInput = projectInput.extend({ automationId: z.string() });
const scheduleInput = projectInput.extend({
  cron: z.string().trim().min(1).max(500),
  timeZone: z.string().min(1).max(100),
});
const configInput = scheduleInput.extend({
  instruction: z.string().trim().min(1).max(32_000),
  capabilities: z
    .array(haloAutomationCapabilitySchema)
    .max(haloAutomationCapabilities.length),
  maxDurationSeconds: z.number().int().min(1).max(2_147_483_647),
});

function parseSchedule({ cron, timeZone }: z.infer<typeof scheduleInput>) {
  try {
    return parseAutomationSchedule(cron, timeZone);
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: error instanceof Error ? error.message : "Invalid schedule.",
    });
  }
}

export const haloAutomationRouter = createTRPCRouter({
  capabilities: haloAutomationProcedure
    .input(projectInput)
    .query(({ ctx, input }) =>
      haloAutomationCapabilities.filter((scope) =>
        hasProjectAccess({
          session: ctx.session,
          scope,
          projectId: input.projectId,
        }),
      ),
    ),
  transcript: haloAutomationProcedure
    .input(automationInput.extend({ runId: z.string() }))
    .query(({ ctx, input }) =>
      getHaloAutomationTranscript(ctx.prisma, ctx.session.user.id, input),
    ),
  lifecycle: haloAutomationProcedure
    .input(
      automationInput.extend({
        action: haloAutomationActionSchema,
      }),
    )
    .mutation(({ ctx, input }) =>
      applyHaloAutomationAction(ctx.prisma, ctx.session, input),
    ),
  preview: haloAutomationProcedure
    .input(scheduleInput)
    .query(({ input }) =>
      previewAutomationSchedule(parseSchedule(input), new Date()),
    ),
  list: haloAutomationProcedure
    .input(projectInput.extend({ view: z.enum(["current", "deleted"]) }))
    .query(({ ctx, input }) =>
      ctx.prisma.haloAutomation.findMany({
        where: {
          projectId: input.projectId,
          creatorId: ctx.session.user.id,
          deletedAt: input.view === "deleted" ? { not: null } : null,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        include: {
          runs: {
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 1,
            select: { status: true, reason: true },
          },
        },
      }),
    ),
  detail: haloAutomationProcedure
    .input(automationInput)
    .query(async ({ ctx, input }) => {
      const automation = await ctx.prisma.haloAutomation.findFirst({
        where: {
          id: input.automationId,
          projectId: input.projectId,
          creatorId: ctx.session.user.id,
        },
        select: {
          id: true,
          instruction: true,
          cron: true,
          timeZone: true,
          maxDurationSeconds: true,
          capabilities: true,
          deletedAt: true,
          pausedAt: true,
        },
      });
      if (!automation) throw new TRPCError({ code: "NOT_FOUND" });
      return automation;
    }),
  history: haloAutomationProcedure
    .input(automationInput.extend({ cursor: z.string().optional() }))
    .query(({ ctx, input }) =>
      getHaloAutomationHistory(ctx.prisma, ctx.session.user.id, input),
    ),
  create: haloAutomationProcedure
    .input(configInput)
    .mutation(({ ctx, input }) => {
      parseSchedule(input);
      validateCapabilities(ctx.session, input);
      return ctx.prisma.haloAutomation.create({
        data: {
          ...input,
          capabilities: [...new Set(input.capabilities)],
          creatorId: ctx.session.user.id,
          evaluatedThrough: new Date(),
        },
      });
    }),
  save: haloAutomationProcedure
    .input(configInput.extend({ automationId: z.string() }))
    .mutation(({ ctx, input }) => {
      parseSchedule(input);
      validateCapabilities(ctx.session, input);
      return saveHaloAutomation(ctx.prisma, ctx.session.user.id, input);
    }),
});
