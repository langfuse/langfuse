import {
  DecisionModelQuestionType,
  EvalTargetObject,
  TRANSCRIPT_EVAL_COLUMN,
  type FilterState,
} from "@langfuse/shared";
import { describe, expect, it } from "vitest";

import { getDefaultCodeEvalSource } from "@/src/features/evals/utils/code-eval-template-starter-examples";
import { prepareEvaluatorDraft } from "@/src/features/evals/v2/fns/evaluators/prepareEvaluatorDraft";
import { createEmptyQuestion } from "@/src/features/evals/v2/fns/evaluators/decisionModelQuestions";
import { targetForDefaultMapping } from "@/src/features/evals/v2/fns/evaluators/targetForDefaultMapping";
import {
  TRANSCRIPT_DEFAULT_FIELDS,
  variableFieldsForTarget,
} from "@/src/features/evals/v2/fns/rules/transcriptAssignments";
import {
  createEvaluatorSetupStore,
  selectHasValidModel,
} from "./evaluatorSetupStore";
import type { NormalizedEvaluatorDefinition } from "@/src/features/evals/v2/server/evaluators/evaluatorTypes";

const TRACE_DEFAULT_FIELD =
  TRANSCRIPT_DEFAULT_FIELDS[EvalTargetObject.TRACE_TRANSCRIPT];

/** A judge whose default mapping reads the given column for each variable. */
function judge(
  columns: Record<string, string>,
  jsonSelector: string | null = null,
): NormalizedEvaluatorDefinition {
  const vars = Object.keys(columns);
  return {
    type: "LLM_AS_JUDGE",
    promptMessages: [
      {
        role: "user",
        content: `Judge ${vars.map((variable) => `{{${variable}}}`).join(" ")}`,
      },
    ],
    provider: null,
    model: null,
    modelParams: null,
    vars,
    variableMapping: vars.map((variable) => ({
      templateVariable: variable,
      selectedColumnId: columns[variable]!,
      jsonSelector,
    })),
    outputDefinition: {
      dataType: "NUMERIC",
      score: { description: "Score" },
      reasoning: { description: "Reasoning" },
    },
  };
}

const CODE_DEFINITION: NormalizedEvaluatorDefinition = {
  type: "CODE",
  sourceCode: "return { score: 1 };",
  sourceCodeLanguage: "TYPESCRIPT",
};

const active = (targetObject: string) => ({ enabled: true, targetObject });
const paused = (targetObject: string) => ({ enabled: false, targetObject });

describe("createEvaluatorSetupStore", () => {
  it("starts new evaluator descriptions empty", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });

    expect(store.getState().scoreOutput).toMatchObject({
      scoreDescription: "",
      reasoningDescription: "",
    });
  });

  it("reorders prompt messages and keeps the final message", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { actions } = store.getState();

    actions.setPromptMessage(0, { role: "system", content: "Rubric" });
    actions.addPromptMessage();
    actions.setPromptMessage(1, { role: "user", content: "Case" });
    actions.reorderPromptMessage(1, 0);

    expect(store.getState().promptMessages).toEqual([
      { role: "user", content: "Case" },
      { role: "system", content: "Rubric" },
    ]);
    expect(store.getState().promptMessageIds).toHaveLength(2);

    actions.removePromptMessage(0);
    actions.removePromptMessage(0);
    expect(store.getState().promptMessages).toEqual([
      { role: "system", content: "Rubric" },
    ]);
  });

  it("keeps prompt messages and code drafts when switching evaluator type", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { actions } = store.getState();

    actions.setPromptMessage(0, {
      role: "user",
      content: "Judge {{output}}",
    });
    actions.setSourceCode("return { score: 1 };");
    actions.setType("CODE");
    actions.setType("LLM_AS_JUDGE");

    expect(store.getState()).toMatchObject({
      type: "LLM_AS_JUDGE",
      promptMessages: [{ role: "user", content: "Judge {{output}}" }],
      sourceCode: "return { score: 1 };",
    });
  });

  it("resets variable mappings to the defaults of a new test target", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { actions } = store.getState();
    actions.setPromptMessage(0, {
      role: "user",
      content: "Judge {{input}} {{output}}",
    });
    actions.setVariableField("output", {
      selectedColumnId: "metadata",
      jsonSelector: "$.answer",
    });

    actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    expect(store.getState().variableFields).toEqual({
      input: TRACE_DEFAULT_FIELD,
      output: TRACE_DEFAULT_FIELD,
    });

    actions.setTargetObject(EvalTargetObject.EVENT);
    expect(store.getState().variableFields).toEqual({});
  });

  it("swaps an unedited starter prompt for the one of a new test target", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { actions } = store.getState();
    const starter = store.getState().promptMessages;

    actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    expect(store.getState().promptMessages[0]?.content).toContain(
      "{{messages}}",
    );
    expect(store.getState().variableFields).toEqual({
      messages: TRACE_DEFAULT_FIELD,
    });

    actions.setTargetObject(EvalTargetObject.EVENT);
    expect(store.getState().promptMessages).toEqual(starter);

    const edited = { role: "user" as const, content: "Judge {{output}}" };
    actions.setPromptMessage(0, edited);
    actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    expect(store.getState().promptMessages).toEqual([edited]);
  });

  it("maps the variables of a new evaluator type to the transcript on trace messages", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { actions } = store.getState();
    actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);

    actions.setType("DECISION_MODEL");
    expect(store.getState().stateKeys).toEqual(["messages"]);
    expect(store.getState().variableFields).toEqual({
      messages: TRACE_DEFAULT_FIELD,
    });

    actions.setType("LLM_AS_JUDGE");
    expect(store.getState().variableFields).toEqual({
      messages: TRACE_DEFAULT_FIELD,
    });
  });

  it("maps the variables of a session to all threads", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { actions } = store.getState();
    const allThreads = {
      selectedColumnId: TRANSCRIPT_EVAL_COLUMN,
      jsonSelector: null,
    };

    actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    actions.setTargetObject(EvalTargetObject.SESSION_TRANSCRIPT);
    expect(store.getState().promptMessages[0]?.content).toContain(
      "{{messages}}",
    );
    expect(store.getState().variableFields).toEqual({ messages: allThreads });

    actions.setType("DECISION_MODEL");
    actions.addStateKey();
    expect(
      variableFieldsForTarget(
        EvalTargetObject.SESSION_TRANSCRIPT,
        store.getState().variableFields,
      ),
    ).toEqual({ messages: allThreads, field_2: allThreads });
  });

  it("swaps only untouched decision model state keys when the test target changes", () => {
    const untouched = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "DECISION_MODEL",
      mode: "create",
    });
    untouched
      .getState()
      .actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    expect(untouched.getState().stateKeys).toEqual(["messages"]);
    untouched.getState().actions.setTargetObject(EvalTargetObject.EVENT);
    expect(untouched.getState().stateKeys).toEqual(["input", "output"]);

    const referenced = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "DECISION_MODEL",
      mode: "create",
    });
    referenced.getState().actions.addQuestion({
      ...createEmptyQuestion(DecisionModelQuestionType.NOUL),
      instructions: "Is the answer acceptable?",
      criteria: { true: "`output` answers `input`", false: "" },
    });
    referenced
      .getState()
      .actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    expect(referenced.getState().stateKeys).toEqual(["input", "output"]);

    const edited = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "DECISION_MODEL",
      mode: "create",
    });
    edited.getState().actions.renameStateKey("output", "answer");
    edited
      .getState()
      .actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    expect(edited.getState().stateKeys).toEqual(["input", "answer"]);
  });

  it.each([
    EvalTargetObject.EVENT,
    EvalTargetObject.TRACE_TRANSCRIPT,
    EvalTargetObject.SESSION_TRANSCRIPT,
  ])("maps a variable typed into the prompt to the %s default", (target) => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { actions } = store.getState();
    const targetDefaults = variableFieldsForTarget(target, {
      goal: { selectedColumnId: "input", jsonSelector: null },
    });

    actions.setTargetObject(target);
    actions.setPromptMessage(0, { role: "user", content: "{{goal}}" });

    expect(prepareEvaluatorDraft(store.getState()).mappings).toEqual([
      { variable: "goal", fieldState: targetDefaults.goal },
    ]);
  });

  it("opens a trace-only evaluator on trace messages without rewriting its stored mapping", () => {
    const definition = {
      type: "LLM_AS_JUDGE" as const,
      promptMessages: [
        { role: "user" as const, content: "{{threads}} {{input}}" },
      ],
      provider: null,
      model: null,
      modelParams: null,
      vars: ["threads", "input"],
      variableMapping: [
        {
          templateVariable: "threads",
          selectedColumnId: TRANSCRIPT_EVAL_COLUMN,
          jsonSelector: "$[1].messages",
        },
        { templateVariable: "input", selectedColumnId: "input" },
      ],
      outputDefinition: {
        version: 1,
        score: { dataType: "NUMERIC", description: "Score" },
        reasoning: { description: "Reasoning" },
      },
    } as unknown as NormalizedEvaluatorDefinition;
    const evaluator = { name: "Trace judge", description: null, definition };
    const storedFields = {
      threads: {
        selectedColumnId: TRANSCRIPT_EVAL_COLUMN,
        jsonSelector: "$[1].messages",
      },
      input: { selectedColumnId: "input", jsonSelector: null },
    };

    const store = createEvaluatorSetupStore({
      initialEvaluator: evaluator,
      initialTargetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      mode: "edit",
    });
    expect(store.getState().targetObject).toBe(
      EvalTargetObject.TRACE_TRANSCRIPT,
    );
    expect(store.getState().variableFields).toEqual(storedFields);
    expect(
      variableFieldsForTarget(
        EvalTargetObject.TRACE_TRANSCRIPT,
        store.getState().variableFields,
      ),
    ).toEqual({
      threads: storedFields.threads,
      input: TRACE_DEFAULT_FIELD,
    });

    store.getState().actions.applyDefinition(definition);
    expect(store.getState().variableFields).toEqual(storedFields);

    store.getState().actions.setTargetObject(EvalTargetObject.EVENT);
    store.getState().actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    expect(store.getState().variableFields).toEqual({
      threads: storedFields.threads,
      input: TRACE_DEFAULT_FIELD,
    });

    const withoutTarget = createEvaluatorSetupStore({
      initialEvaluator: evaluator,
      mode: "edit",
    });
    expect(withoutTarget.getState().targetObject).toBe(EvalTargetObject.EVENT);
  });

  it.each([
    {
      name: "a threads mapping on its linked session rule",
      definition: judge({ messages: "threads" }),
      linkedRules: [paused(EvalTargetObject.SESSION_TRANSCRIPT)],
      expected: EvalTargetObject.SESSION_TRANSCRIPT,
    },
    {
      name: "a threads mapping without a trace or session rule on traces",
      definition: judge({ messages: "threads" }),
      linkedRules: [active(EvalTargetObject.EVENT)],
      expected: EvalTargetObject.TRACE_TRANSCRIPT,
    },
    {
      name: "a threads mapping on an active session rule behind a newer observation rule",
      definition: judge({ messages: "threads" }),
      linkedRules: [
        active(EvalTargetObject.EVENT),
        active(EvalTargetObject.SESSION_TRANSCRIPT),
      ],
      expected: EvalTargetObject.SESSION_TRANSCRIPT,
    },
    {
      name: "a threads mapping on a paused session rule despite an active observation rule",
      definition: judge({ messages: "threads" }),
      linkedRules: [
        active(EvalTargetObject.EVENT),
        paused(EvalTargetObject.SESSION_TRANSCRIPT),
      ],
      expected: EvalTargetObject.SESSION_TRANSCRIPT,
    },
    {
      name: "a threads mapping on an active trace rule before a newer paused session rule",
      definition: judge({ messages: "threads" }),
      linkedRules: [
        paused(EvalTargetObject.SESSION_TRANSCRIPT),
        active(EvalTargetObject.TRACE_TRANSCRIPT),
      ],
      expected: EvalTargetObject.TRACE_TRANSCRIPT,
    },
    {
      name: "an observation mapping on observations despite a linked session rule",
      definition: judge({ output: "output" }),
      linkedRules: [active(EvalTargetObject.SESSION_TRANSCRIPT)],
      expected: EvalTargetObject.EVENT,
    },
    {
      name: "a mapping of threads and observation fields on observations",
      definition: judge({ messages: "threads", output: "output" }),
      linkedRules: [active(EvalTargetObject.TRACE_TRANSCRIPT)],
      expected: EvalTargetObject.EVENT,
    },
    {
      name: "a judge without variables on its linked trace rule",
      definition: judge({}),
      linkedRules: [active(EvalTargetObject.TRACE_TRANSCRIPT)],
      expected: EvalTargetObject.TRACE_TRANSCRIPT,
    },
    {
      name: "a code evaluator on its linked session rule",
      definition: CODE_DEFINITION,
      linkedRules: [active(EvalTargetObject.SESSION_TRANSCRIPT)],
      expected: EvalTargetObject.SESSION_TRANSCRIPT,
    },
    {
      name: "a code evaluator on its active observation rule before a paused session rule",
      definition: CODE_DEFINITION,
      linkedRules: [
        paused(EvalTargetObject.SESSION_TRANSCRIPT),
        active(EvalTargetObject.EVENT),
      ],
      expected: EvalTargetObject.EVENT,
    },
  ])("opens $name", ({ definition, linkedRules, expected }) => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: { name: "Judge", description: null, definition },
      initialTargetObject: targetForDefaultMapping(definition, linkedRules),
      mode: "edit",
    });

    expect(store.getState().targetObject).toBe(expected);
  });

  it("restores a saved observation mapping when returning from traces", () => {
    const definition = judge({ output: "metadata" }, "$.docs");
    const store = createEvaluatorSetupStore({
      initialEvaluator: { name: "Judge", description: null, definition },
      mode: "edit",
    });
    const { actions } = store.getState();

    actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    expect(store.getState().variableFields).toEqual({
      output: TRACE_DEFAULT_FIELD,
    });

    actions.setTargetObject(EvalTargetObject.EVENT);
    expect(store.getState().variableFields).toEqual({
      output: { selectedColumnId: "metadata", jsonSelector: "$.docs" },
    });
  });

  it("follows the default mapping of a restored version", () => {
    const definition = judge({ output: "output" });
    const store = createEvaluatorSetupStore({
      initialEvaluator: { name: "Judge", description: null, definition },
      mode: "edit",
    });
    const { actions } = store.getState();

    actions.applyDefinition(judge({ output: "threads" }));
    expect(store.getState().targetObject).toBe(
      EvalTargetObject.TRACE_TRANSCRIPT,
    );

    actions.applyDefinition(judge({ output: "metadata" }, "$.docs"));
    expect(store.getState().targetObject).toBe(EvalTargetObject.EVENT);
    actions.setTargetObject(EvalTargetObject.TRACE_TRANSCRIPT);
    actions.setTargetObject(EvalTargetObject.EVENT);
    expect(store.getState().variableFields).toEqual({
      output: { selectedColumnId: "metadata", jsonSelector: "$.docs" },
    });

    actions.applyDefinition(judge({ output: "threads" }), [
      active(EvalTargetObject.SESSION_TRANSCRIPT),
    ]);
    expect(store.getState().targetObject).toBe(
      EvalTargetObject.SESSION_TRANSCRIPT,
    );
  });

  it("initializes an existing code evaluator", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: {
        name: "Has output",
        description: "Checks for output",
        definition: {
          type: "CODE",
          sourceCode: "return { score: output ? 1 : 0 };",
          sourceCodeLanguage: "TYPESCRIPT",
        },
      },
      mode: "edit",
    });

    expect(store.getState()).toMatchObject({
      type: "CODE",
      name: "Has output",
      description: "Checks for output",
      sourceCode: "return { score: output ? 1 : 0 };",
      sourceCodeLanguage: "TYPESCRIPT",
      sampleFilter: [
        {
          column: "isRootObservation",
          type: "boolean",
          operator: "=",
          value: true,
        },
      ],
    });
  });

  it("leaves variables of a legacy trace or dataset mapping unmapped", () => {
    const legacyMapping = [
      {
        templateVariable: "output",
        langfuseObject: "trace",
        selectedColumnId: "output",
      },
      {
        templateVariable: "expected",
        langfuseObject: "dataset_item",
        selectedColumnId: "expected_output",
      },
    ];
    const store = createEvaluatorSetupStore({
      initialEvaluator: {
        name: "Correctness",
        description: "Compares the answer to the expected output",
        definition: {
          type: "LLM_AS_JUDGE",
          promptMessages: [
            { role: "user", content: "Judge {{output}} against {{expected}}" },
          ],
          provider: null,
          model: null,
          modelParams: null,
          vars: ["output", "expected"],
          variableMapping: legacyMapping,
          outputDefinition: {
            dataType: "NUMERIC",
            score: { description: "Correctness" },
            reasoning: { description: "Explain the score" },
          },
        },
      },
      mode: "edit",
    });

    expect(store.getState().variableFields).toEqual({
      output: { selectedColumnId: null, jsonSelector: null },
      expected: { selectedColumnId: null, jsonSelector: null },
    });
  });

  it("prefills an existing evaluator from its first assigned rule", () => {
    const initialSampleFilter = [
      {
        column: "type",
        type: "stringOptions" as const,
        operator: "any of" as const,
        value: ["GENERATION"],
      },
    ];
    const store = createEvaluatorSetupStore({
      initialEvaluator: {
        name: "Generation evaluator",
        description: null,
        definition: {
          type: "CODE",
          sourceCode: "return { score: 1 };",
          sourceCodeLanguage: "TYPESCRIPT",
        },
      },
      initialSampleFilter,
      mode: "edit",
    });

    expect(store.getState().sampleFilter).toBe(initialSampleFilter);
  });

  it("preserves an explicitly empty filter from an assigned rule", () => {
    const initialSampleFilter: FilterState = [];
    const store = createEvaluatorSetupStore({
      initialEvaluator: {
        name: "All observations evaluator",
        description: null,
        definition: {
          type: "CODE",
          sourceCode: "return { score: 1 };",
          sourceCodeLanguage: "TYPESCRIPT",
        },
      },
      initialSampleFilter,
      mode: "edit",
    });

    expect(store.getState().sampleFilter).toBe(initialSampleFilter);
  });

  it("starts a blank code evaluator from the gallery", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "CODE",
      mode: "create",
    });

    expect(store.getState()).toMatchObject({
      type: "CODE",
      sourceCodeLanguage: "TYPESCRIPT",
      sourceCode: getDefaultCodeEvalSource("TYPESCRIPT"),
    });
  });

  it("starts a new code evaluator on the trace starter when the target is a trace", () => {
    const opened = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "CODE",
      initialTargetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      mode: "create",
    });
    expect(opened.getState().sourceCode).toBe(
      getDefaultCodeEvalSource("TYPESCRIPT", EvalTargetObject.TRACE_TRANSCRIPT),
    );

    const switched = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "LLM_AS_JUDGE",
      initialTargetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      mode: "create",
    });
    switched.getState().actions.setType("CODE");
    expect(switched.getState().sourceCode).toBe(
      getDefaultCodeEvalSource("TYPESCRIPT", EvalTargetObject.TRACE_TRANSCRIPT),
    );
  });

  it("swaps an unedited code starter between the session and observation targets", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "CODE",
      mode: "create",
    });
    const { actions } = store.getState();

    actions.setTargetObject(EvalTargetObject.SESSION_TRANSCRIPT);
    expect(store.getState().sourceCode).toContain("ctx.session.threads");

    actions.setTargetObject(EvalTargetObject.EVENT);
    expect(store.getState().sourceCode).toBe(
      getDefaultCodeEvalSource("TYPESCRIPT"),
    );
  });

  it("keeps separate starter drafts for TypeScript and Python", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      initialType: "CODE",
      mode: "create",
    });

    store.getState().actions.setSourceCodeLanguage("PYTHON");
    expect(store.getState().sourceCode).toBe(
      getDefaultCodeEvalSource("PYTHON"),
    );

    store.getState().actions.setSourceCode("def evaluate(ctx):\n  return []");
    store.getState().actions.setSourceCodeLanguage("TYPESCRIPT");
    expect(store.getState().sourceCode).toBe(
      getDefaultCodeEvalSource("TYPESCRIPT"),
    );

    store.getState().actions.setSourceCodeLanguage("PYTHON");
    expect(store.getState().sourceCode).toBe("def evaluate(ctx):\n  return []");
  });

  it("keeps the selected code template when switching between TypeScript and Python", () => {
    const tsTemplate = "function evaluate(ctx) { return { scores: [] }; }";
    const pyTemplate =
      "def evaluate(ctx):\n  return EvaluationResult(scores=[])";
    const store = createEvaluatorSetupStore({
      initialEvaluator: {
        name: "Check if Output Is an Exact Match",
        description: "Checks exact match.",
        definition: {
          type: "CODE",
          sourceCode: tsTemplate,
          sourceCodeLanguage: "TYPESCRIPT",
        },
        sourceCodeDrafts: {
          TYPESCRIPT: tsTemplate,
          PYTHON: pyTemplate,
        },
      },
      mode: "create",
    });

    store.getState().actions.setSourceCodeLanguage("PYTHON");
    expect(store.getState()).toMatchObject({
      name: "Check if Output Is an Exact Match",
      sourceCodeLanguage: "PYTHON",
      sourceCode: pyTemplate,
    });

    const editedPy =
      "def evaluate(ctx):\n  return EvaluationResult(scores=[Score(name='x', value=True)])";
    store.getState().actions.setSourceCode(editedPy);
    store.getState().actions.setSourceCodeLanguage("TYPESCRIPT");
    expect(store.getState().sourceCode).toBe(tsTemplate);

    store.getState().actions.setSourceCodeLanguage("PYTHON");
    expect(store.getState().sourceCode).toBe(editedPy);
  });

  it("falls back to the trace starter when a trace code evaluator without a Python draft switches to Python", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: {
        name: "Custom trace code",
        description: null,
        definition: {
          type: "CODE",
          sourceCode: "function evaluate(ctx) { return { scores: [] }; }",
          sourceCodeLanguage: "TYPESCRIPT",
        },
      },
      initialTargetObject: EvalTargetObject.TRACE_TRANSCRIPT,
      mode: "edit",
    });

    store.getState().actions.setSourceCodeLanguage("PYTHON");
    expect(store.getState().sourceCode).toBe(
      getDefaultCodeEvalSource("PYTHON", EvalTargetObject.TRACE_TRANSCRIPT),
    );
  });

  it("keeps sample filters available for the rule creation handoff", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const sampleFilter = [
      {
        column: "type",
        type: "stringOptions" as const,
        operator: "any of" as const,
        value: ["GENERATION"],
      },
    ];

    store.getState().actions.setSampleFilter(sampleFilter);

    expect(store.getState().sampleFilter).toBe(sampleFilter);
  });

  it("prefills sample filters for new evaluators", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });

    expect(store.getState().sampleFilter).toEqual([
      {
        column: "isRootObservation",
        type: "boolean",
        operator: "=",
        value: true,
      },
    ]);
  });

  it("derives whether any usable model is available", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });

    expect(selectHasValidModel(store.getState())).toBe(false);

    store
      .getState()
      .actions.setDefaultModel({ provider: "OpenAI", model: "gpt-4.1-mini" });
    expect(selectHasValidModel(store.getState())).toBe(true);

    store.getState().actions.setDefaultModel(null);
    store
      .getState()
      .actions.selectModel({ provider: "OpenAI", model: "gpt-4.1" });
    expect(selectHasValidModel(store.getState())).toBe(true);

    store.getState().actions.setType("CODE");
    expect(selectHasValidModel(store.getState())).toBe(true);
  });

  it("keeps configured parameters for the selected model and resets them when the model changes", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });
    const { actions } = store.getState();

    actions.configureModel(
      { provider: "OpenAI", model: "gpt-4.1-mini" },
      { temperature: 0.2 },
    );
    actions.selectModel({ provider: "OpenAI", model: "gpt-4.1-mini" });
    expect(store.getState().modelParams).toEqual({ temperature: 0.2 });

    actions.selectModel({ provider: "OpenAI", model: "gpt-4.1" });
    expect(store.getState().modelParams).toBeNull();
  });

  it("loads an old LLM definition without replacing evaluator metadata", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: {
        name: "Answer quality",
        description: "Checks answer quality",
        definition: {
          type: "CODE",
          sourceCode: "return { score: 1 };",
          sourceCodeLanguage: "TYPESCRIPT",
        },
      },
      mode: "edit",
    });
    const sampleFilter = store.getState().sampleFilter;

    store.getState().actions.applyDefinition({
      type: "LLM_AS_JUDGE",
      promptMessages: [{ role: "user", content: "Judge {{output}}" }],
      provider: "openai",
      model: "gpt-4.1-mini",
      modelParams: { temperature: 0.2 },
      vars: ["output"],
      variableMapping: [
        {
          templateVariable: "output",
          selectedColumnId: "output",
          jsonSelector: null,
        },
      ],
      outputDefinition: {
        dataType: "NUMERIC",
        score: {
          description: "Answer quality",
          minValue: 0,
          maxValue: 1,
        },
        reasoning: { description: "Explain the score" },
      },
    });

    expect(store.getState()).toMatchObject({
      type: "LLM_AS_JUDGE",
      name: "Answer quality",
      description: "Checks answer quality",
      promptMessages: [{ role: "user", content: "Judge {{output}}" }],
      modelMode: "custom",
      selectedModel: { provider: "openai", model: "gpt-4.1-mini" },
      modelParams: { temperature: 0.2 },
      variableFields: {
        output: { selectedColumnId: "output", jsonSelector: null },
      },
    });
    expect(store.getState().sampleFilter).toBe(sampleFilter);
  });

  it("loads an old code definition", () => {
    const store = createEvaluatorSetupStore({
      initialEvaluator: null,
      mode: "create",
    });

    store.getState().actions.applyDefinition({
      type: "CODE",
      sourceCode: "def evaluate(ctx):\n  return []",
      sourceCodeLanguage: "PYTHON",
    });

    expect(store.getState()).toMatchObject({
      type: "CODE",
      sourceCode: "def evaluate(ctx):\n  return []",
      sourceCodeLanguage: "PYTHON",
      sourceCodeDrafts: {
        PYTHON: "def evaluate(ctx):\n  return []",
      },
    });
  });
});
