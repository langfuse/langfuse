import { EvalTargetObject } from "@langfuse/shared";

import {
  createRuleSetupStore,
  findIdleTimeError,
  findUnreadableAssignments,
  isRuleDraftDirty,
} from "./createRuleSetupStore";

describe("rule setup store", () => {
  const initialDraft = {
    name: "Initial",
    filter: [],
    sampling: 1,
    assignments: [
      {
        evaluatorId: "first",
        evaluatorName: "First",
        evaluatorType: "LLM_AS_JUDGE" as const,
        defaultVariableMapping: [],
        variableMapping: null,
      },
      {
        evaluatorId: "second",
        evaluatorName: "Second",
        evaluatorType: "LLM_AS_JUDGE" as const,
        defaultVariableMapping: [],
        variableMapping: null,
      },
    ],
  };

  it("preserves unrelated references when one field changes", () => {
    const store = createRuleSetupStore(initialDraft);
    const before = store.getState();

    store.getState().actions.setName("Changed");

    expect(store.getState().filter).toBe(before.filter);
    expect(store.getState().assignments).toBe(before.assignments);
  });

  it("only replaces the assignment whose mapping changes", () => {
    const store = createRuleSetupStore(initialDraft);
    const before = store.getState().assignments;

    store.getState().actions.setVariableMapping("first", []);

    expect(store.getState().assignments[0]).not.toBe(before[0]);
    expect(store.getState().assignments[1]).toBe(before[1]);
  });

  it("tracks whether the persisted rule draft actually changed", () => {
    const store = createRuleSetupStore(initialDraft);

    expect(isRuleDraftDirty(store.getState())).toBe(false);

    store.getState().actions.setSampling(0.5);

    expect(isRuleDraftDirty(store.getState())).toBe(true);
  });

  it.each([
    { targetObject: EvalTargetObject.TRACE_TRANSCRIPT, tooLong: "3601" },
    { targetObject: EvalTargetObject.SESSION_TRANSCRIPT, tooLong: "7141" },
  ])(
    "makes an idle time edit alone savable for $targetObject",
    ({ targetObject, tooLong }) => {
      const store = createRuleSetupStore(initialDraft, { targetObject });

      store.getState().actions.setIdleSeconds("60");
      expect(isRuleDraftDirty(store.getState())).toBe(true);
      expect(findIdleTimeError(store.getState())).toBeNull();

      store.getState().actions.setIdleSeconds("");
      expect(isRuleDraftDirty(store.getState())).toBe(true);
      expect(findIdleTimeError(store.getState())).toBeNull();

      store.getState().actions.setIdleSeconds(tooLong);
      expect(findIdleTimeError(store.getState())).not.toBeNull();
    },
  );

  it("drops filters the trace scope rejects or hides when switching to it", () => {
    const store = createRuleSetupStore(initialDraft);
    const kept = {
      column: "environment",
      type: "stringOptions" as const,
      operator: "any of" as const,
      value: ["production"],
    };
    store.getState().actions.setFilter([
      {
        column: "calledToolNames",
        type: "arrayOptions",
        operator: "any of",
        value: ["search"],
      },
      { ...kept, operator: "none of" },
      {
        column: "isExperimentItemRootSpan",
        type: "boolean",
        operator: "=",
        value: true,
      },
      kept,
    ]);

    store.getState().actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);

    expect(store.getState().filter).toEqual([kept]);
  });

  it("does not treat automatic sample selection as a rule change", () => {
    const store = createRuleSetupStore(initialDraft);

    store.getState().actions.setSelectedObservation({ id: "sample" } as never);

    expect(isRuleDraftDirty(store.getState())).toBe(false);
  });

  it("flags judge mappings the target cannot read until they are remapped", () => {
    const observationMapping = [
      { templateVariable: "input", selectedColumnId: "input" },
    ];
    const threadsMapping = [
      {
        templateVariable: "input",
        selectedColumnId: "threads",
        jsonSelector: "$[0].messages",
      },
    ];
    const draft = (defaultVariableMapping: typeof observationMapping) => ({
      ...initialDraft,
      assignments: [
        {
          evaluatorId: "judge",
          evaluatorName: "Judge",
          evaluatorType: "LLM_AS_JUDGE" as const,
          defaultVariableMapping,
          variableMapping: null,
        },
        {
          evaluatorId: "code",
          evaluatorName: "Code",
          evaluatorType: "CODE" as const,
          defaultVariableMapping,
          variableMapping: null,
        },
      ],
    });
    const unreadable = (store: ReturnType<typeof createRuleSetupStore>) =>
      findUnreadableAssignments(store.getState()).map(
        ({ evaluatorId, variables }) => ({ evaluatorId, variables }),
      );

    const observationRule = createRuleSetupStore(draft(threadsMapping));
    expect(unreadable(observationRule)).toEqual([
      { evaluatorId: "judge", variables: ["input"] },
    ]);
    observationRule
      .getState()
      .actions.setVariableMapping("judge", observationMapping);
    expect(unreadable(observationRule)).toEqual([]);

    const traceRule = createRuleSetupStore(draft(observationMapping), {
      targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
    });
    expect(unreadable(traceRule)).toEqual([
      { evaluatorId: "judge", variables: ["input"] },
    ]);
    traceRule.getState().actions.setVariableMapping("judge", threadsMapping);
    expect(unreadable(traceRule)).toEqual([]);

    const unmapped = [{ templateVariable: "input", selectedColumnId: "" }];
    observationRule.getState().actions.setVariableMapping("judge", unmapped);
    expect(unreadable(observationRule)).toEqual([]);
    traceRule.getState().actions.setVariableMapping("judge", unmapped);
    expect(unreadable(traceRule)).toEqual([
      { evaluatorId: "judge", variables: ["input"] },
    ]);
  });
});
