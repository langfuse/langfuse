import {
  EvalTargetObject,
  stableJsonStringify,
  type FilterState,
} from "@langfuse/shared";
import type { RuleFilterTarget } from "./ruleTypes";

function conditionKey(condition: FilterState[number]) {
  const value = Array.isArray(condition.value)
    ? [...condition.value].sort((left, right) =>
        stableJsonStringify(left).localeCompare(stableJsonStringify(right)),
      )
    : condition.value;

  return stableJsonStringify({ ...condition, value });
}

export function filterStateKey(filter: FilterState) {
  return stableJsonStringify(filter.map(conditionKey).sort());
}

export function filtersMatch(left: FilterState, right: FilterState) {
  return filterStateKey(left) === filterStateKey(right);
}

export const RULE_SCOPE_LABEL = {
  [EvalTargetObject.EVENT]: "observation",
  [EvalTargetObject.TRACE_TRANSCRIPT]: "trace",
  [EvalTargetObject.SESSION_TRANSCRIPT]: "session",
} satisfies Record<RuleFilterTarget, string>;

export function fallbackRuleName(
  filter: FilterState,
  targetObject: RuleFilterTarget = EvalTargetObject.EVENT,
) {
  if (filter.length === 0) return `All ${RULE_SCOPE_LABEL[targetObject]}s`;

  return filter
    .map((condition) => {
      const column =
        "key" in condition && condition.key
          ? `${condition.column}.${condition.key}`
          : condition.column;
      const value = Array.isArray(condition.value)
        ? condition.value.join(", ")
        : String(condition.value);
      return `${column} ${condition.operator}${value ? ` ${value}` : ""}`;
    })
    .join(" · ")
    .slice(0, 200);
}
