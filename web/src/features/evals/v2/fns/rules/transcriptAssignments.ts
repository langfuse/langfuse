/* eslint-disable @repo/export-rules */
import {
  EvalTargetObject,
  findUnreadableVariables,
  isTranscriptTargetObject,
  TRANSCRIPT_EVAL_COLUMN,
  type ObservationVariableMapping,
} from "@langfuse/shared";
import isEqual from "lodash/isEqual";

import type { EvaluatorTargetObject } from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import type { VariableFieldState } from "@/src/features/evals/v2/types/variableMapping";

/** A variable's default binding: the first thread's messages of a trace, all threads of a session. */
export const TRANSCRIPT_DEFAULT_FIELDS = {
  [EvalTargetObject.TRACE_TRANSCRIPT]: {
    selectedColumnId: TRANSCRIPT_EVAL_COLUMN,
    jsonSelector: "$[0].messages",
  },
  [EvalTargetObject.SESSION_TRANSCRIPT]: {
    selectedColumnId: TRANSCRIPT_EVAL_COLUMN,
    jsonSelector: null,
  },
} satisfies Partial<Record<EvalTargetObject, VariableFieldState>>;

/**
 * A transcript rule reads only threads: a threads mapping keeps its JSON path,
 * any other variable stays unmapped until the rule maps it.
 */
function transcriptMapping(mapping: ObservationVariableMapping[]) {
  return mapping.map((entry) =>
    entry.selectedColumnId === TRANSCRIPT_EVAL_COLUMN
      ? {
          templateVariable: entry.templateVariable,
          selectedColumnId: TRANSCRIPT_EVAL_COLUMN,
          jsonSelector: entry.jsonSelector ?? null,
        }
      : {
          templateVariable: entry.templateVariable,
          selectedColumnId: "",
          jsonSelector: null,
        },
  );
}

/** The mapping the test panel runs on and a save persists. */
export function variableFieldsForTarget(
  targetObject: EvaluatorTargetObject,
  variableFields: Record<string, VariableFieldState>,
) {
  if (!isTranscriptTargetObject(targetObject)) return variableFields;
  return Object.fromEntries(
    Object.entries(variableFields).map(([variable, field]) => [
      variable,
      field.selectedColumnId === TRANSCRIPT_EVAL_COLUMN
        ? field
        : TRANSCRIPT_DEFAULT_FIELDS[targetObject],
    ]),
  );
}

export type RuleNeedingOverride = ReturnType<
  typeof rulesNeedingOverride
>[number];

/** Rules that inherit an evaluator mapping their target cannot read, so each needs an override. */
export function rulesNeedingOverride(
  evaluatorMapping: ObservationVariableMapping[],
  assignments: {
    variableMapping: ObservationVariableMapping[] | null;
    evaluationRule: {
      id: string;
      name: string;
      targetObject: string;
      enabled: boolean;
    };
  }[],
) {
  return assignments.flatMap(({ variableMapping, evaluationRule }) =>
    variableMapping === null &&
    findUnreadableVariables(evaluatorMapping, evaluationRule.targetObject)
      .length > 0
      ? [
          {
            id: evaluationRule.id,
            name: evaluationRule.name,
            targetObject: evaluationRule.targetObject,
            enabled: evaluationRule.enabled,
          },
        ]
      : [],
  );
}

/** An assignment inherits the evaluator's mapping (null) unless the rule changes it. */
export function transcriptAssignments(
  assignments: {
    evaluatorId: string;
    variableMapping: ObservationVariableMapping[] | null;
    defaultVariableMapping?: ObservationVariableMapping[] | null;
  }[],
) {
  return assignments.map(
    ({ evaluatorId, variableMapping, defaultVariableMapping }) => {
      if (variableMapping === null) return { evaluatorId, variableMapping };
      const mapping = transcriptMapping(variableMapping);
      const inheritsDefault = isEqual(
        mapping,
        transcriptMapping(defaultVariableMapping ?? []),
      );
      return { evaluatorId, variableMapping: inheritsDefault ? null : mapping };
    },
  );
}
