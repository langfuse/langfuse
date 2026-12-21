import { auditLog } from "@/src/features/audit-logs/auditLog";
import {
  hasProjectAccess,
  throwIfNoProjectAccess,
} from "@/src/features/rbac/utils/checkProjectAccess";
import {
  createTRPCRouter,
  protectedProjectProcedure,
  type ProjectAuthedContext,
} from "@/src/server/api/trpc";
import { z } from "zod";
import {
  ActivationCostEstimatesSchema,
  CreateEvaluatorSchema,
  DeleteEvaluatorsSchema,
  EvaluatorDefinitionInputSchema,
  EvaluatorIdSchema,
  EvaluatorIdsSchema,
  EvaluatorOptionsSchema,
  EvaluatorVersionsSchema,
  ListEvaluatorGallerySchema,
  ListEvaluatorsSchema,
  SuggestEvaluatorTextSchema,
  UpdateEvaluatorSchema,
} from "./evaluatorTypes";
import { EvaluatorService } from "./evaluatorService";
import { throwIfSessionEvalsUnavailable } from "@/src/features/evals/server/sessionEvalsAccess";
import { throwIfTraceTranscriptEvalsUnavailable } from "@/src/features/evals/server/traceTranscriptEvalsAccess";
import { canViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { canViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";
import { ruleRouter } from "../rules/ruleRouter";
import type { RuleVisibility } from "../rules/ruleRepository";
import { getActivationCostEstimates } from "./activationCostService";

const TestEvaluatorBaseSchema = z.object({
  projectId: z.string(),
  evaluatorId: z.string(),
  definition: EvaluatorDefinitionInputSchema,
});

const TestEvaluatorSchema = z.union([
  TestEvaluatorBaseSchema.extend({
    sessionId: z.string().min(1),
    /** Session anchor; observations from one day before it onwards are read. */
    timestamp: z.coerce.date(),
  }),
  TestEvaluatorBaseSchema.extend({
    /** Absent when the test evaluates the trace transcript instead of one observation. */
    observationId: z.string().optional(),
    traceId: z.string(),
    startTime: z.coerce.date(),
  }),
]);

function serviceForContext(ctx: ProjectAuthedContext) {
  return new EvaluatorService(ctx.prisma, ({ action, evaluatorId }) =>
    auditEvaluator(ctx, action, evaluatorId),
  );
}

/** Rule assignments that count toward an evaluator's rules and status. */
function assignmentVisibility(ctx: ProjectAuthedContext): RuleVisibility {
  return {
    includeTraceTranscriptRules: true,
    includeSessionTranscriptRules: canViewSessionEvals(
      ctx.session,
      ctx.session.projectId,
    ),
  };
}

function auditEvaluator(
  ctx: ProjectAuthedContext,
  action: "create" | "update" | "delete",
  evaluatorId: string,
) {
  return auditLog({
    session: ctx.session,
    resourceType: "evalTemplate",
    resourceId: evaluatorId,
    action,
  });
}

export const evaluatorRouter = createTRPCRouter({
  rules: ruleRouter,
  list: protectedProjectProcedure
    .input(ListEvaluatorsSchema)
    .query(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:read",
      });
      return serviceForContext(ctx).list({
        ...input,
        projectId: ctx.session.projectId,
        ruleVisibility: assignmentVisibility(ctx),
      });
    }),

  listGallery: protectedProjectProcedure
    .input(ListEvaluatorGallerySchema)
    .query(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:read",
      });
      const service = serviceForContext(ctx);
      const params = {
        ...input,
        projectId: ctx.session.projectId,
      };
      const [result, totalItems] = await Promise.all([
        service.listCursor(params),
        input.cursor ? undefined : service.count(params),
      ]);

      return {
        ...result,
        totalItems,
      };
    }),

  filterOptions: protectedProjectProcedure
    .input(ListEvaluatorsSchema.pick({ projectId: true }))
    .query(({ ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:read",
      });
      return serviceForContext(ctx).listFilterOptions(ctx.session.projectId);
    }),

  options: protectedProjectProcedure
    .input(EvaluatorOptionsSchema)
    .query(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:read",
      });
      return serviceForContext(ctx).listOptions({
        ...input,
        projectId: ctx.session.projectId,
      });
    }),

  get: protectedProjectProcedure
    .input(EvaluatorIdSchema)
    .query(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:read",
      });
      return serviceForContext(ctx).getWithSampleFilter(
        ctx.session.projectId,
        input.evaluatorId,
      );
    }),

  versions: protectedProjectProcedure
    .input(EvaluatorVersionsSchema)
    .query(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:read",
      });
      return serviceForContext(ctx).listVersions({
        ...input,
        projectId: ctx.session.projectId,
      });
    }),

  executionSummaries: protectedProjectProcedure
    .input(EvaluatorIdsSchema)
    .query(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evalJobExecution:read",
      });
      return serviceForContext(ctx).getExecutionSummaries({
        ...input,
        projectId: ctx.session.projectId,
      });
    }),

  costByEvaluatorIds: protectedProjectProcedure
    .input(EvaluatorIdsSchema)
    .query(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evalJobExecution:read",
      });
      return serviceForContext(ctx).getTotalCosts({
        ...input,
        projectId: ctx.session.projectId,
      });
    }),

  activationCostEstimates: protectedProjectProcedure
    .input(ActivationCostEstimatesSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evalJobExecution:read",
      });
      const canRunMissingCostTest = hasProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      const { shouldRunMissingTest, ...estimateInput } = input;
      let missingCostMode: "probe" | "wait" | "skip" = "skip";
      if (canRunMissingCostTest) {
        missingCostMode = shouldRunMissingTest ? "probe" : "wait";
      }
      return getActivationCostEstimates({
        ...estimateInput,
        projectId: ctx.session.projectId,
        orgId: ctx.session.orgId,
        missingCostMode,
        shouldReadFromObservationsTable:
          ctx.session.user.v4BetaEnabled !== true,
      });
    }),

  create: protectedProjectProcedure
    .input(CreateEvaluatorSchema)
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:CUD",
      });
      const service = serviceForContext(ctx);
      return service.create(
        { ...input, projectId: ctx.session.projectId },
        ctx.session.user.id,
      );
    }),

  update: protectedProjectProcedure
    .input(UpdateEvaluatorSchema)
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:CUD",
      });
      const service = serviceForContext(ctx);
      return service.update(
        { ...input, projectId: ctx.session.projectId },
        ctx.session.user.id,
        {
          ruleVisibility: {
            includeTraceTranscriptRules: canViewTraceTranscriptsEvals(
              ctx.session,
              ctx.session.projectId,
            ),
            includeSessionTranscriptRules: canViewSessionEvals(
              ctx.session,
              ctx.session.projectId,
            ),
          },
        },
      );
    }),

  reactivate: protectedProjectProcedure
    .input(EvaluatorIdSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:CUD",
      });
      return serviceForContext(ctx).reactivate({
        projectId: ctx.session.projectId,
        evaluatorId: input.evaluatorId,
      });
    }),

  delete: protectedProjectProcedure
    .input(EvaluatorIdSchema)
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:CUD",
      });
      const service = serviceForContext(ctx);
      await service.delete(ctx.session.projectId, input.evaluatorId);
      return { success: true };
    }),

  deleteMany: protectedProjectProcedure
    .input(DeleteEvaluatorsSchema)
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:CUD",
      });
      const service = serviceForContext(ctx);
      await service.deleteMany(
        { ...input, projectId: ctx.session.projectId },
        { ruleVisibility: assignmentVisibility(ctx) },
      );
      return { success: true };
    }),

  test: protectedProjectProcedure
    .input(TestEvaluatorSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:CUD",
      });
      if ("sessionId" in input) {
        throwIfNoProjectAccess({
          session: ctx.session,
          projectId: ctx.session.projectId,
          scope: "sessions:read",
        });
        throwIfSessionEvalsUnavailable(ctx.session, ctx.session.projectId);
        return serviceForContext(ctx).testEvaluatorOnSession({
          orgId: ctx.session.orgId,
          projectId: ctx.session.projectId,
          evaluatorId: input.evaluatorId,
          definition: input.definition,
          sessionId: input.sessionId,
          timestamp: input.timestamp,
        });
      }
      if (input.observationId === undefined) {
        throwIfTraceTranscriptEvalsUnavailable(
          ctx.session,
          ctx.session.projectId,
        );
        return serviceForContext(ctx).testEvaluatorOnTrace({
          orgId: ctx.session.orgId,
          projectId: ctx.session.projectId,
          evaluatorId: input.evaluatorId,
          definition: input.definition,
          traceId: input.traceId,
          timestamp: input.startTime,
        });
      }
      return serviceForContext(ctx).testEvaluator({
        orgId: ctx.session.orgId,
        projectId: ctx.session.projectId,
        evaluatorId: input.evaluatorId,
        definition: input.definition,
        observationId: input.observationId,
        traceId: input.traceId,
        startTime: input.startTime,
        shouldReadFromObservationsTable:
          ctx.session.user.v4BetaEnabled !== true,
      });
    }),

  suggestName: protectedProjectProcedure
    .input(SuggestEvaluatorTextSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:CUD",
      });
      return serviceForContext(ctx).suggestName({
        ...input,
        projectId: ctx.session.projectId,
        userId: ctx.session.user.id,
      });
    }),

  suggestDescription: protectedProjectProcedure
    .input(SuggestEvaluatorTextSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluator:CUD",
      });
      return serviceForContext(ctx).suggestDescription({
        ...input,
        projectId: ctx.session.projectId,
        userId: ctx.session.user.id,
      });
    }),
});
