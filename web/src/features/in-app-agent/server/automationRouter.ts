import { TRPCError } from "@trpc/server";
import { z } from "zod";
import {
  parseAutomationTriggers,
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

const DEFAULT_MAX_DURATION_SECONDS = 600;

const projectInput = z.object({ projectId: z.string() });
const automationInput = projectInput.extend({ automationId: z.string() });
const cronInput = z.string().trim().min(1).max(500);
const scheduleInput = projectInput.extend({
  cron: cronInput,
  timeZone: z.string().min(1).max(100),
});
const configInput = scheduleInput.omit({ cron: true }).extend({
  triggers: z.array(cronInput).min(1).max(10),
  name: z.string().trim().min(1).max(80),
  instruction: z.string().trim().min(1).max(32_000),
  capabilities: z
    .array(haloAutomationCapabilitySchema)
    .max(haloAutomationCapabilities.length)
    .optional(),
});

function parseSchedule(triggers: string[], timeZone: string) {
  try {
    return parseAutomationTriggers(triggers, timeZone);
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
      previewAutomationSchedule(
        parseSchedule([input.cron], input.timeZone),
        new Date(),
      ),
    ),
  list: haloAutomationProcedure
    .input(projectInput)
    .query(async ({ ctx, input }) => {
      const where = {
        projectId: input.projectId,
        creatorId: ctx.session.user.id,
      };
      const now = Date.now();
      const countRuns = (days: number) =>
        ctx.prisma.haloAutomationRun.groupBy({
          by: ["automationId"],
          where: {
            automation: where,
            createdAt: { gte: new Date(now - days * 86_400_000) },
          },
          _count: { _all: true },
        });
      const [automations, counts7d, counts30d] = await Promise.all([
        ctx.prisma.haloAutomation.findMany({
          where,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: {
            runs: {
              orderBy: [{ createdAt: "desc" }, { id: "desc" }],
              take: 1,
              select: { status: true, reason: true },
            },
          },
        }),
        countRuns(7),
        countRuns(30),
      ]);
      const runs7d = new Map(
        counts7d.map((row) => [row.automationId, row._count._all]),
      );
      const runs30d = new Map(
        counts30d.map((row) => [row.automationId, row._count._all]),
      );
      return automations.map((automation) => ({
        ...automation,
        runCount7d: runs7d.get(automation.id) ?? 0,
        runCount30d: runs30d.get(automation.id) ?? 0,
      }));
    }),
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
          name: true,
          triggers: true,
          timeZone: true,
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
      parseSchedule(input.triggers, input.timeZone);
      if (input.capabilities)
        validateCapabilities(ctx.session, {
          ...input,
          capabilities: input.capabilities,
        });
      return ctx.prisma.haloAutomation.create({
        data: {
          ...input,
          capabilities: [...new Set(input.capabilities ?? [])],
          creatorId: ctx.session.user.id,
          evaluatedThrough: new Date(),
          maxDurationSeconds: DEFAULT_MAX_DURATION_SECONDS,
        },
      });
    }),
  save: haloAutomationProcedure
    .input(configInput.extend({ automationId: z.string() }))
    .mutation(({ ctx, input }) => {
      parseSchedule(input.triggers, input.timeZone);
      if (input.capabilities)
        validateCapabilities(ctx.session, {
          ...input,
          capabilities: input.capabilities,
        });
      return saveHaloAutomation(ctx.prisma, ctx.session.user.id, input);
    }),
});
