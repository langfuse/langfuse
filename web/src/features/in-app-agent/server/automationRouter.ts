import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { isInAppAgentInstanceEnabled } from "@langfuse/shared/in-app-agent/server/modelProvider";
import {
  parseAutomationTriggers,
  previewAutomationSchedule,
} from "@langfuse/shared/in-app-agent/server/automationSchedule";
import {
  applyHaloAutomationAction,
  createHaloAutomation,
  getHaloAutomationHistory,
  getHaloAutomationTranscript,
  haloAutomationActionSchema,
  listHaloAutomations,
  saveHaloAutomation,
  scheduleTriggers,
} from "./automationService";
import {
  createTRPCRouter,
  protectedProjectProcedureWithForbiddenNonMember,
} from "@/src/server/api/trpc";
import {
  hasProjectAccess,
  throwIfNoProjectAccess,
} from "@/src/features/rbac/utils/checkProjectAccess";
import { hasInternalAccess } from "@langfuse/shared";
import {
  haloAutomationCapabilities,
  haloAutomationCapabilitySchema,
} from "@langfuse/shared/in-app-agent/server/mcpPolicy";

const haloAutomationProcedure =
  protectedProjectProcedureWithForbiddenNonMember.use(({ ctx, next }) => {
    if (
      !hasInternalAccess({
        email: ctx.session.user.email,
        isExperimentalFeaturesEnabled:
          ctx.session.environment?.enableExperimentalFeatures === true,
      })
    ) {
      throw new TRPCError({ code: "FORBIDDEN" });
    }
    if (!isInAppAgentInstanceEnabled()) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "In-app agent is not enabled on this instance.",
      });
    }
    return next();
  });

const projectInput = z.object({ projectId: z.string() });
const readAutomationProcedure = haloAutomationProcedure
  .input(projectInput)
  .use(({ ctx, input, next }) => {
    throwIfNoProjectAccess({
      session: ctx.session,
      projectId: input.projectId,
      scope: "haloAutomations:read",
    });
    return next();
  });
const writeAutomationProcedure = haloAutomationProcedure
  .input(projectInput)
  .use(({ ctx, input, next }) => {
    throwIfNoProjectAccess({
      session: ctx.session,
      projectId: input.projectId,
      scope: "haloAutomations:CUD",
    });
    return next();
  });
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

async function parseSchedule(triggers: string[], timeZone: string) {
  try {
    return await parseAutomationTriggers(triggers, timeZone);
  } catch (error) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: error instanceof Error ? error.message : "Invalid schedule.",
    });
  }
}

export const haloAutomationRouter = createTRPCRouter({
  capabilities: readAutomationProcedure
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
  transcript: readAutomationProcedure
    .input(automationInput.extend({ runId: z.string() }))
    .query(({ ctx, input }) =>
      getHaloAutomationTranscript(ctx.prisma, ctx.session, input),
    ),
  lifecycle: writeAutomationProcedure
    .input(
      automationInput.extend({
        action: haloAutomationActionSchema,
      }),
    )
    .mutation(({ ctx, input }) =>
      applyHaloAutomationAction(ctx.prisma, ctx.session, input),
    ),
  preview: readAutomationProcedure
    .input(scheduleInput)
    .query(async ({ input }) =>
      previewAutomationSchedule(
        await parseSchedule([input.cron], input.timeZone),
        new Date(),
      ),
    ),
  list: readAutomationProcedure
    .input(projectInput)
    .query(({ ctx, input }) =>
      listHaloAutomations(ctx.prisma, input.projectId),
    ),
  detail: readAutomationProcedure
    .input(automationInput)
    .query(async ({ ctx, input }) => {
      const automation = await ctx.prisma.haloAutomation.findFirst({
        where: {
          id: input.automationId,
          projectId: input.projectId,
        },
        select: {
          id: true,
          instruction: true,
          name: true,
          triggers: scheduleTriggers,
          capabilities: true,
          deletedAt: true,
          pausedAt: true,
        },
      });
      if (!automation) {
        throw new TRPCError({ code: "NOT_FOUND" });
      }
      return {
        ...automation,
        triggers: automation.triggers.map(({ cron }) => cron),
        timeZone: automation.triggers[0]?.timeZone ?? "UTC",
      };
    }),
  history: readAutomationProcedure
    .input(automationInput.extend({ cursor: z.string().optional() }))
    .query(({ ctx, input }) =>
      getHaloAutomationHistory(ctx.prisma, ctx.session, input),
    ),
  create: writeAutomationProcedure
    .input(configInput)
    .mutation(async ({ ctx, input }) => {
      await parseSchedule(input.triggers, input.timeZone);
      return createHaloAutomation(ctx.prisma, ctx.session, input);
    }),
  save: writeAutomationProcedure
    .input(configInput.extend({ automationId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      await parseSchedule(input.triggers, input.timeZone);
      return saveHaloAutomation(ctx.prisma, ctx.session, input);
    }),
});
