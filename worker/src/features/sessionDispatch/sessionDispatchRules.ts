import {
  EvalTargetObject,
  coerceLegacyEmptyMetadataFilters,
  evalFilterEmptyEqualsNullColumns,
  mapEventEvalFilterColumnIdToField,
  sessionTranscriptFilterDefinition,
  validateEvaluatorFiltersForTarget,
  type FilterState,
  type ObservationEvalFilterFields,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  InMemoryFilterService,
  logger,
  recordIncrement,
} from "@langfuse/shared/src/server";
import {
  getDeterministicSamplingValue,
  shouldSampleEvaluation,
} from "../evaluation/deterministicSampling";
import { activeSessionRulesWhere } from "./sessionEvalsProcessingGate";

const MAX_SESSION_ID_LENGTH = 200;

type SessionDispatchRule = {
  id: string;
  projectId: string;
  filter: FilterState;
  sampling: number;
};

/** Active session rules of the project, with predicates validated once per batch. */
export async function fetchSessionDispatchRules(
  projectId: string,
): Promise<SessionDispatchRule[]> {
  const rules = await prisma.evaluationRule.findMany({
    where: activeSessionRulesWhere(projectId),
    select: { id: true, filter: true, sampling: true },
  });

  return rules.flatMap((rule) => {
    const validation = validateEvaluatorFiltersForTarget({
      targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
      filter: coerceLegacyEmptyMetadataFilters(rule.filter),
    });
    if (!validation.isValid) {
      logger.warn("Skipping session rule with unsupported filters", {
        projectId,
        ruleId: rule.id,
        issues: validation.issues,
      });
      return [];
    }

    return [
      {
        id: rule.id,
        projectId,
        sampling: Number(rule.sampling),
        filter: validation.validatedFilters.map((filter) => {
          const column = sessionTranscriptFilterDefinition.columns.find(
            (column) =>
              column.id === filter.column ||
              column.name === filter.column ||
              column.aliases?.includes(filter.column),
          )!;
          // SQL-compatible string options on tags mean array membership in memory.
          return filter.type === "stringOptions" &&
            column.type === "arrayOptions"
            ? { ...filter, column: column.id, type: "arrayOptions" as const }
            : { ...filter, column: column.id };
        }),
      },
    ];
  });
}

/**
 * The session rules this observation selects for its session. All predicates
 * must match one observation; admission and every rule sample on the same
 * deterministic session value. Undefined when the session is not admitted.
 */
export function selectSessionDispatchRules(
  observation: ObservationEvalFilterFields,
  samplingRate: number,
  rules: SessionDispatchRule[],
): { sessionId: string; ruleIds: string[] } | undefined {
  const sessionId = observation.session_id;
  if (!sessionId) return undefined;
  if (sessionId.length > MAX_SESSION_ID_LENGTH) {
    recordIncrement("langfuse.session_dispatch.skipped_spans", 1, {
      reason: "session_id_too_long",
    });
    return undefined;
  }

  const samplingValue = getDeterministicSamplingValue(
    JSON.stringify([observation.project_id, sessionId]),
  );
  if (!shouldSampleEvaluation({ samplingValue, samplingRate })) {
    return undefined;
  }

  const ruleIds = rules
    .filter(
      (rule) =>
        rule.projectId === observation.project_id &&
        InMemoryFilterService.evaluateFilter(
          observation,
          rule.filter,
          mapEventEvalFilterColumnIdToField,
          { emptyEqualsNullColumns: evalFilterEmptyEqualsNullColumns },
        ) &&
        shouldSampleEvaluation({ samplingValue, samplingRate: rule.sampling }),
    )
    .map((rule) => rule.id);
  return { sessionId, ruleIds };
}
