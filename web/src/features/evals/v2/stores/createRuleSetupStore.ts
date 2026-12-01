import {
  EvalTargetObject,
  EvalTemplateTypeEnum,
  findUnreadableVariables,
  TopicsTargetObject,
  validateEvaluatorFiltersForTarget,
  type FilterState,
} from "@langfuse/shared";
import isEqual from "lodash/isEqual";
import { createStore } from "zustand/vanilla";

import { TRACE_EVAL_HIDDEN_FILTER_COLUMNS } from "@/src/features/evals/v2/constants/traceEvalHiddenFilterColumns";
import type {
  RuleDraft,
  RuleSetupStore,
  RuleSetupStoreState,
  RuleTargetObject,
} from "@/src/features/evals/v2/types/rules";

// The builder hides rejected filters, yet saving still submits them.
function filtersAcceptedBy(
  targetObject: RuleTargetObject,
  filter: FilterState,
): FilterState {
  const rejected = new Set(
    validateEvaluatorFiltersForTarget({ targetObject, filter }).issues.map(
      ({ index }) => index,
    ),
  );
  const dropped = (condition: FilterState[number], index: number) =>
    rejected.has(index) ||
    (targetObject === TopicsTargetObject &&
      TRACE_EVAL_HIDDEN_FILTER_COLUMNS.has(condition.column));
  return filter.some(dropped)
    ? filter.filter((condition, index) => !dropped(condition, index))
    : filter;
}

export function createRuleSetupStore(
  initialDraft: RuleDraft,
  targetSetup: {
    targetObject: RuleTargetObject;
    /** Switching target swaps the filter while it still equals the current target's default. */
    defaultFilterFor?: (targetObject: RuleTargetObject) => FilterState;
  } = { targetObject: EvalTargetObject.EVENT },
): RuleSetupStore {
  const { defaultFilterFor } = targetSetup;
  return createStore<ReturnType<RuleSetupStore["getState"]>>((set) => ({
    ...initialDraft,
    initialDraft,
    selectedObservation: null,
    targetObject: targetSetup.targetObject,
    actions: {
      setName: (name) => set({ name }),
      setFilter: (filter) => set({ filter }),
      setSampling: (sampling) => set({ sampling }),
      setTargetObject: (targetObject) =>
        set((state) => ({
          targetObject,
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

export function isRuleDraftDirty(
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
