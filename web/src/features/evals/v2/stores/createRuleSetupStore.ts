import {
  EvalTargetObject,
  EvalTemplateTypeEnum,
  findUnreadableVariables,
  isTranscriptTargetObject,
  validateEvaluatorFiltersForTarget,
  type FilterState,
} from "@langfuse/shared";
import isEqual from "lodash/isEqual";
import { createStore } from "zustand/vanilla";

import {
  RULE_IDLE_SECONDS_MIN,
  RULE_IDLE_TIME,
} from "@/src/features/evals/v2/constants/ruleIdleTime";
import { TRACE_EVAL_HIDDEN_FILTER_COLUMNS } from "@/src/features/evals/v2/constants/traceEvalHiddenFilterColumns";
import type {
  RuleDraft,
  RuleSetupStore,
  RuleSetupStoreState,
} from "@/src/features/evals/v2/types/rules";

// The builder hides rejected filters, yet saving still submits them.
function filtersAcceptedBy(
  targetObject: EvalTargetObject,
  filter: FilterState,
): FilterState {
  const rejected = new Set(
    validateEvaluatorFiltersForTarget({ targetObject, filter }).issues.map(
      ({ index }) => index,
    ),
  );
  const dropped = (condition: FilterState[number], index: number) =>
    rejected.has(index) ||
    (targetObject === EvalTargetObject.TRACE_TRANSCRIPT &&
      TRACE_EVAL_HIDDEN_FILTER_COLUMNS.has(condition.column));
  return filter.some(dropped)
    ? filter.filter((condition, index) => !dropped(condition, index))
    : filter;
}

export function createRuleSetupStore(
  initialDraft: RuleDraft,
  targetSetup: {
    targetObject: EvalTargetObject;
    /** Switching target swaps the filter while it still equals the current target's default. */
    defaultFilterFor?: (targetObject: EvalTargetObject) => FilterState;
  } = { targetObject: EvalTargetObject.EVENT },
): RuleSetupStore {
  const { defaultFilterFor } = targetSetup;
  return createStore<ReturnType<RuleSetupStore["getState"]>>((set) => ({
    ...initialDraft,
    initialDraft,
    selectedObservation: null,
    targetObject: targetSetup.targetObject,
    idleSeconds: null,
    actions: {
      setName: (name) => set({ name }),
      setFilter: (filter) => set({ filter }),
      setSampling: (sampling) => set({ sampling }),
      setIdleSeconds: (idleSeconds) => set({ idleSeconds }),
      setTargetObject: (targetObject) =>
        set((state) => ({
          targetObject,
          idleSeconds: null,
          filter:
            defaultFilterFor &&
            isEqual(state.filter, defaultFilterFor(state.targetObject))
              ? defaultFilterFor(targetObject)
              : filtersAcceptedBy(targetObject, state.filter),
          assignments: state.assignments.map((assignment) =>
            assignment.variableMapping &&
            findUnreadableVariables(assignment.variableMapping, targetObject)
              .length > 0
              ? { ...assignment, variableMapping: null }
              : assignment,
          ),
        })),
      attachEvaluator: (assignment) =>
        set((state) => ({ assignments: [...state.assignments, assignment] })),
      detachEvaluator: (evaluatorId) =>
        set((state) => ({
          assignments: state.assignments.filter(
            (assignment) => assignment.evaluatorId !== evaluatorId,
          ),
        })),
      setVariableMapping: (evaluatorId, variableMapping) =>
        set((state) => ({
          assignments: state.assignments.map((assignment) =>
            assignment.evaluatorId === evaluatorId
              ? { ...assignment, variableMapping }
              : assignment,
          ),
        })),
      setSelectedObservation: (selectedObservation) =>
        set({ selectedObservation }),
    },
  }));
}

/** Whether the rule itself changed; the idle time is a project setting. */
export function hasRuleChanges(
  state: ReturnType<RuleSetupStore["getState"]>,
): boolean {
  return (
    JSON.stringify({
      name: state.name,
      filter: state.filter,
      sampling: state.sampling,
      assignments: state.assignments,
    }) !== JSON.stringify(state.initialDraft)
  );
}

export function isRuleDraftDirty(
  state: ReturnType<RuleSetupStore["getState"]>,
): boolean {
  return hasRuleChanges(state) || state.idleSeconds !== null;
}

/** Why the edited idle time cannot be saved, or null when it can. */
export function findIdleTimeError({
  targetObject,
  idleSeconds,
}: Pick<RuleSetupStoreState, "targetObject" | "idleSeconds">): string | null {
  if (idleSeconds === null || !isTranscriptTargetObject(targetObject))
    return null;
  const { maxSeconds } = RULE_IDLE_TIME[targetObject];
  const seconds = Number(idleSeconds);
  return Number.isInteger(seconds) &&
    seconds >= RULE_IDLE_SECONDS_MIN &&
    seconds <= maxSeconds
    ? null
    : `Set the idle time between ${RULE_IDLE_SECONDS_MIN} and ${maxSeconds.toLocaleString("en-US")} seconds.`;
}

/**
 * Judge and decision-model assignments whose effective mapping reads columns
 * the target does not provide. Code evaluators have no mapping to check.
 */
export function findUnreadableAssignments(
  state: Pick<RuleSetupStoreState, "assignments" | "targetObject">,
) {
  return state.assignments.flatMap((assignment) => {
    if (assignment.evaluatorType === EvalTemplateTypeEnum.CODE) return [];
    const variables = findUnreadableVariables(
      assignment.variableMapping ?? assignment.defaultVariableMapping,
      state.targetObject,
    );
    return variables.length > 0 ? [{ ...assignment, variables }] : [];
  });
}
