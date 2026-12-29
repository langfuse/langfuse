import {
  SESSION_IDLE_MS_MAX,
  SESSION_IDLE_MS_MIN,
  TRACE_IDLE_MS_MAX,
  TRACE_IDLE_MS_MIN,
  getSessionIdsFromEvents,
  getTracingReadinessSettings,
  saveTracingReadinessSettings as persistTracingReadinessSettings,
  type TracingReadinessSettings,
} from "@langfuse/shared/src/server";
import {
  EvalTargetObject,
  validateEvaluatorFiltersForTarget,
} from "@langfuse/shared";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import {
  auditedQuery,
  ref,
} from "@/src/features/audit-logs/server/auditedQuery";
import { JOB_CONFIGURATION_AUDIT_LOG_RESOURCE_TYPE } from "@/src/features/evals/server/audit-log-resource-types";
import { throwIfNoProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { throwIfSessionEvalsUnavailable } from "@/src/features/evals/server/sessionEvalsAccess";
import { canViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";
import { throwIfTraceTranscriptEvalsUnavailable } from "@/src/features/evals/server/traceTranscriptEvalsAccess";
import { canViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import {
  createTRPCRouter,
  protectedProjectProcedure,
  type ProjectAuthedContext,
} from "@/src/server/api/trpc";
import { RuleService } from "./ruleService";
import {
  CreateOrAttachFromEvaluatorFiltersSchema,
  CreateRuleSchema,
  CreateSessionTranscriptRuleSchema,
  CreateTraceTranscriptRuleSchema,
  EvaluatorRulesSchema,
  ExperimentDatasetRulesSchema,
  ListMatchingSessionsSchema,
  ListRulesSchema,
  RuleAssignmentIdSchema,
  RuleAssignmentSchema,
  RuleIdSchema,
  RuleIdsSchema,
  RuleSelectionSchema,
  SetRuleEnabledSchema,
  SetRulesEnabledSchema,
  SuggestRuleNameSchema,
  UpdateRuleSchema,
  type RuleFilterTarget,
} from "./ruleTypes";

/** Opts into each transcript target only when the session passes its evals gate. */
function serviceForContext(ctx: ProjectAuthedContext) {
  return new RuleService(
    ctx.prisma,
    ({ action, ruleId }) =>
      auditLog({
        session: ctx.session,
        resourceType: JOB_CONFIGURATION_AUDIT_LOG_RESOURCE_TYPE,
        resourceId: ruleId,
        action,
      }),
    {
      includeTraceTranscriptRules: canViewTraceTranscriptsEvals(
        ctx.session,
        ctx.session.projectId,
      ),
      includeSessionTranscriptRules: canViewSessionEvals(
        ctx.session,
        ctx.session.projectId,
      ),
    },
  );
}

function throwIfRuleTargetUnavailable(
  ctx: ProjectAuthedContext,
  targetObject: RuleFilterTarget | undefined,
) {
  if (targetObject === EvalTargetObject.TRACE_TRANSCRIPT) {
    throwIfTraceTranscriptEvalsUnavailable(ctx.session, ctx.session.projectId);
  } else if (targetObject === EvalTargetObject.SESSION_TRANSCRIPT) {
    throwIfSessionEvalsUnavailable(ctx.session, ctx.session.projectId);
  }
}

async function saveReadinessSettings(
  ctx: ProjectAuthedContext,
  settings: Partial<TracingReadinessSettings>,
) {
  const before = await getTracingReadinessSettings(ctx.session.projectId);
  const saved = await persistTracingReadinessSettings(
    ctx.session.projectId,
    settings,
    { userId: ctx.session.user.id },
  );
  await auditLog({
    session: ctx.session,
    resourceType: "project",
    resourceId: ctx.session.projectId,
    action: "update",
    before,
    after: saved,
  });
  return saved;
}

export const ruleRouter = createTRPCRouter({
  list: protectedProjectProcedure
    .input(ListRulesSchema)
    .query(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:read",
      });
      return serviceForContext(ctx).list({
        ...input,
        projectId: ctx.session.projectId,
      });
    }),

  filterOptions: protectedProjectProcedure
    .input(ListRulesSchema.pick({ projectId: true }))
    .query(({ ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:read",
      });
      return serviceForContext(ctx).listFilterOptions(ctx.session.projectId);
    }),

  reusableFilters: protectedProjectProcedure
    .input(ListRulesSchema.pick({ projectId: true }))
    .query(({ ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:read",
      });
      return serviceForContext(ctx).listReusableFilters(ctx.session.projectId);
    }),

  get: protectedProjectProcedure.input(RuleIdSchema).query(({ input, ctx }) => {
    throwIfNoProjectAccess({
      session: ctx.session,
      projectId: ctx.session.projectId,
      scope: "evaluationRule:read",
    });
    return serviceForContext(ctx).get(ctx.session.projectId, input.ruleId);
  }),

  costByRuleIds: protectedProjectProcedure
    .input(RuleIdsSchema)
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

  listRulesForEvaluator: protectedProjectProcedure
    .input(EvaluatorRulesSchema)
    .query(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:read",
      });
      return serviceForContext(ctx).listRulesForEvaluator(
        ctx.session.projectId,
        input.evaluatorId,
      );
    }),

  listForExperimentDataset: protectedProjectProcedure
    .input(ExperimentDatasetRulesSchema)
    .query(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:read",
      });
      return serviceForContext(ctx).listRulesForExperimentDataset(
        ctx.session.projectId,
        input.datasetId,
      );
    }),

  /**
   * Sessions with an observation in the window that meets every condition of
   * a session rule's filter on its own, as when the rule runs, for testing an
   * evaluator on one. Ordered by each session's latest matching observation.
   */
  listMatchingSessions: auditedQuery(
    protectedProjectProcedure.input(ListMatchingSessionsSchema),
    { resourceType: "session", action: "list" },
    async ({ input, ctx, audit }) => {
      // The filter probes observation fields and the result lists sessions.
      for (const scope of [
        "evaluationRule:read",
        "traces:read",
        "sessions:read",
      ] as const) {
        throwIfNoProjectAccess({
          session: ctx.session,
          projectId: ctx.session.projectId,
          scope,
        });
      }
      throwIfSessionEvalsUnavailable(ctx.session, ctx.session.projectId);
      const { isValid, issues } = validateEvaluatorFiltersForTarget({
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        filter: input.filter,
      });
      if (!isValid) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: issues.map(({ message }) => message).join(" "),
        });
      }
      const sessions = await getSessionIdsFromEvents({
        projectId: ctx.session.projectId,
        filter: input.filter,
        from: input.fromTimestamp,
        to: input.toTimestamp,
        limit: input.limit,
      });
      audit.refs(sessions.map(({ sessionId }) => ref("session", sessionId)));
      audit.count(sessions.length);
      return sessions;
    },
  ),

  suggestName: protectedProjectProcedure
    .input(SuggestRuleNameSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      throwIfRuleTargetUnavailable(ctx, input.targetObject);
      return serviceForContext(ctx).suggestName({
        ...input,
        projectId: ctx.session.projectId,
      });
    }),

  create: protectedProjectProcedure
    .input(CreateRuleSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      return serviceForContext(ctx).create(
        { ...input, projectId: ctx.session.projectId },
        ctx.session.user.id,
      );
    }),

  createTraceTranscriptRule: protectedProjectProcedure
    .input(CreateTraceTranscriptRuleSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      throwIfTraceTranscriptEvalsUnavailable(
        ctx.session,
        ctx.session.projectId,
      );
      return serviceForContext(ctx).createTranscriptRule(
        { ...input, projectId: ctx.session.projectId },
        ctx.session.user.id,
      );
    }),

  createSessionTranscriptRule: protectedProjectProcedure
    .input(CreateSessionTranscriptRuleSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      throwIfSessionEvalsUnavailable(ctx.session, ctx.session.projectId);
      return serviceForContext(ctx).createTranscriptRule(
        { ...input, projectId: ctx.session.projectId },
        ctx.session.user.id,
      );
    }),

  createOrAttachFromEvaluatorFilters: protectedProjectProcedure
    .input(CreateOrAttachFromEvaluatorFiltersSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      throwIfRuleTargetUnavailable(ctx, input.targetObject);
      return serviceForContext(ctx).createOrAttachFromEvaluatorFilters(
        { ...input, projectId: ctx.session.projectId },
        ctx.session.user.id,
      );
    }),

  update: protectedProjectProcedure
    .input(UpdateRuleSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      // Transcript access is enforced on the stored rule via requireRule's visibility.
      return serviceForContext(ctx).update({
        ...input,
        projectId: ctx.session.projectId,
      });
    }),

  setEnabled: protectedProjectProcedure
    .input(SetRuleEnabledSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      return serviceForContext(ctx).setEnabled({
        ...input,
        projectId: ctx.session.projectId,
      });
    }),

  delete: protectedProjectProcedure
    .input(RuleIdSchema)
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      await serviceForContext(ctx).delete(ctx.session.projectId, input.ruleId);
      return { success: true };
    }),

  deleteMany: protectedProjectProcedure
    .input(RuleSelectionSchema)
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      const ruleIds = await serviceForContext(ctx).deleteMany({
        ...input,
        projectId: ctx.session.projectId,
      });
      return { success: true, ruleIds };
    }),

  setManyEnabled: protectedProjectProcedure
    .input(SetRulesEnabledSchema)
    .mutation(async ({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      const ruleIds = await serviceForContext(ctx).setManyEnabled({
        ...input,
        projectId: ctx.session.projectId,
      });
      return { success: true, ruleIds };
    }),

  attach: protectedProjectProcedure
    .input(RuleAssignmentSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      return serviceForContext(ctx).attach({
        projectId: ctx.session.projectId,
        ruleId: input.ruleId,
        assignment: {
          evaluatorId: input.evaluatorId,
          variableMapping: input.variableMapping,
        },
        enableRule: input.enableRule,
      });
    }),

  detach: protectedProjectProcedure
    .input(RuleAssignmentIdSchema)
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      return serviceForContext(ctx).detach({
        ...input,
        projectId: ctx.session.projectId,
      });
    }),

  tracingReadinessSettings: protectedProjectProcedure
    .input(z.object({ projectId: z.string() }))
    .query(({ ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:read",
      });
      throwIfTraceTranscriptEvalsUnavailable(
        ctx.session,
        ctx.session.projectId,
      );
      return getTracingReadinessSettings(ctx.session.projectId);
    }),

  saveTracingReadinessSettings: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        traceIdleMs: z
          .number()
          .int()
          .min(TRACE_IDLE_MS_MIN)
          .max(TRACE_IDLE_MS_MAX)
          .nullable(),
      }),
    )
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      throwIfTraceTranscriptEvalsUnavailable(
        ctx.session,
        ctx.session.projectId,
      );
      return saveReadinessSettings(ctx, { traceIdleMs: input.traceIdleMs });
    }),

  saveSessionIdleTime: protectedProjectProcedure
    .input(
      z.object({
        projectId: z.string(),
        sessionIdleMs: z
          .number()
          .int()
          .min(SESSION_IDLE_MS_MIN)
          .max(SESSION_IDLE_MS_MAX)
          .nullable(),
      }),
    )
    .mutation(({ input, ctx }) => {
      throwIfNoProjectAccess({
        session: ctx.session,
        projectId: ctx.session.projectId,
        scope: "evaluationRule:CUD",
      });
      throwIfSessionEvalsUnavailable(ctx.session, ctx.session.projectId);
      return saveReadinessSettings(ctx, {
        sessionIdleMs: input.sessionIdleMs,
      });
    }),
});
