import {
  findUnreadableVariables,
  type ObservationVariableMapping,
} from "@langfuse/shared";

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
