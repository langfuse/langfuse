import {
  EvalTargetObject,
  EvalTemplateTypeEnum,
  experimentTargetEvalVariableColumns,
  isTranscriptEvalType,
  isTranscriptTargetObject,
  TRANSCRIPT_EVAL_COLUMN,
  type FilterState,
  type ModelConfig,
  type EvalTemplateSourceCodeLanguage,
  type EvaluatorPromptMessage,
} from "@langfuse/shared";
import isEqual from "lodash/isEqual";
import { createStore, type StoreApi } from "zustand/vanilla";

import { inferDefaultMapping } from "@/src/features/evals/utils/evaluator-form-utils";
import { mapNewPromptVariables } from "@/src/features/evals/v2/fns/variableMapping/mapNewPromptVariables";
import { prepareModernRuleVariableMapping } from "@/src/features/evals/v2/fns/variableMapping/prepareModernRuleVariableMapping";
import { getDefaultCodeEvalSource } from "@/src/features/evals/utils/code-eval-template-starter-examples";
import { DEFAULT_OBSERVATION_FILTER_WHEN_REMAPPING } from "@/src/features/evals/utils/evaluator-constants";
import { prepareEvaluatorDraft } from "@/src/features/evals/v2/fns/evaluators/prepareEvaluatorDraft";
import {
  targetForDefaultMapping,
  type LinkedRule,
} from "@/src/features/evals/v2/fns/evaluators/targetForDefaultMapping";
import { TRANSCRIPT_DEFAULT_FIELDS } from "@/src/features/evals/v2/fns/rules/transcriptAssignments";
import type { SampleObservation } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";
import type { SessionSample } from "@/src/features/evals/v2/hooks/useEvaluatorSessionSamples";
import type {
  ActiveVariableMapping,
  VariableFieldState,
} from "@/src/features/evals/v2/types/variableMapping";
import type { JudgeModel } from "@/src/features/evals/v2/judgeModel";
import type { ScoreOutputFormState } from "@/src/features/evals/v2/scoreOutputTypes";
import type { NormalizedEvaluatorDefinition } from "@/src/features/evals/v2/server/evaluators/evaluatorTypes";
import type { EvaluatorSetupDraft } from "@/src/features/evals/v2/types/templateGallery";

type EditableEvaluatorType = NormalizedEvaluatorDefinition["type"];
import { toScoreOutputFormState } from "@/src/features/evals/v2/fns/scoreOutput/toScoreOutputFormState";
import { questionsToDrafts } from "@/src/features/evals/v2/fns/evaluators/decisionModelQuestions";
import {
  extractReferencedStateKeys,
  type DecisionModelQuestionDraft,
} from "@/src/features/evals/v2/types/decisionModel";
import { moveItem } from "@/src/features/evals/v2/fns/moveItem";
import { safeRandomUUID } from "@/src/utils/safe-random-uuid";

const DEFAULT_PROMPT = `Evaluate the quality of the response.

Input: {{input}}
Response: {{output}}`;

const DEFAULT_TRANSCRIPT_PROMPT = `Evaluate the quality of the conversation.

Messages: {{messages}}`;

const DEFAULT_STATE_KEYS = ["input", "output"];

const DEFAULT_TRANSCRIPT_STATE_KEYS = ["messages"];

function buildInitialStateKeys(
  definition: NormalizedEvaluatorDefinition | null | undefined,
  targetObject: EvaluatorTargetObject,
): string[] {
  if (definition?.type === "DECISION_MODEL") return definition.vars;
  return isTranscriptTargetObject(targetObject)
    ? DEFAULT_TRANSCRIPT_STATE_KEYS
    : DEFAULT_STATE_KEYS;
}

function buildInitialVariableFields(
  definition: NormalizedEvaluatorDefinition | null | undefined,
): Record<string, VariableFieldState> {
  if (
    definition?.type !== "LLM_AS_JUDGE" &&
    definition?.type !== "DECISION_MODEL"
  ) {
    return {};
  }

  const { defaultVariableMapping } = prepareModernRuleVariableMapping(
    definition.variableMapping,
    definition.type,
  );
  return Object.fromEntries(
    definition.vars.map((variable) => {
      const stored = defaultVariableMapping.find(
        (mapping) => mapping.templateVariable === variable,
      );
      return [
        variable,
        {
          selectedColumnId: stored
            ? stored.selectedColumnId || null
            : (inferDefaultMapping(variable).selectedColumnId ?? null),
          jsonSelector: stored?.jsonSelector ?? null,
        },
      ];
    }),
  );
}

function buildInitialScoreOutput(
  definition: NormalizedEvaluatorDefinition | null | undefined,
): ScoreOutputFormState {
  return toScoreOutputFormState(
    definition?.type === "LLM_AS_JUDGE" ? definition.outputDefinition : null,
  );
}

function buildInitialQuestions(
  definition: NormalizedEvaluatorDefinition | null | undefined,
): DecisionModelQuestionDraft[] {
  return definition?.type === "DECISION_MODEL"
    ? questionsToDrafts(definition.questions)
    : [];
}

/** What the test runs on: one observation, or all messages of a trace or session. */
export type EvaluatorTargetObject =
  | typeof EvalTargetObject.EVENT
  | typeof EvalTargetObject.TRACE_TRANSCRIPT
  | typeof EvalTargetObject.SESSION_TRANSCRIPT;

/** A height the user gave the expanded test strip, and the default height it returns to. */
type TestResultSize = { height: number; defaultHeight: number };

type EvaluatorSetupStoreActions = {
  setType: (type: EditableEvaluatorType) => void;
  setQuestion: (question: DecisionModelQuestionDraft) => void;
  addQuestion: (question: DecisionModelQuestionDraft) => void;
  removeQuestion: (id: string) => void;
  reorderQuestion: (fromIndex: number, toIndex: number) => void;
  setExpandedQuestionId: (id: string | null) => void;
  addStateKey: () => void;
  renameStateKey: (key: string, next: string) => void;
  removeStateKey: (key: string) => void;
  setPromptMessage: (index: number, message: EvaluatorPromptMessage) => void;
  addPromptMessage: () => void;
  removePromptMessage: (index: number) => void;
  reorderPromptMessage: (fromIndex: number, toIndex: number) => void;
  setSourceCode: (sourceCode: string) => void;
  setSourceCodeLanguage: (
    sourceCodeLanguage: EvalTemplateSourceCodeLanguage,
  ) => void;
  setScoreOutput: (scoreOutput: ScoreOutputFormState) => void;
  setName: (name: string) => void;
  setDescription: (description: string) => void;
  setStepOpen: (step: number, open: boolean) => void;
  setVariableField: (variable: string, fieldState: VariableFieldState) => void;
  setActiveMapping: (activeMapping: ActiveVariableMapping) => void;
  setModelPickerOpen: (modelPickerOpen: boolean) => void;
  setModelMode: (modelMode: "default" | "custom") => void;
  setDefaultModel: (defaultModel: JudgeModel | null) => void;
  selectModel: (selectedModel: JudgeModel) => void;
  configureModel: (selectedModel: JudgeModel, modelParams: ModelConfig) => void;
  setSelectedObservation: (
    selectedObservation: SampleObservation | null,
  ) => void;
  setSampleFilter: (sampleFilter: FilterState) => void;
  setTargetObject: (targetObject: EvaluatorTargetObject) => void;
  setTraceSampleFilter: (traceSampleFilter: FilterState) => void;
  setSessionSampleFilter: (sessionSampleFilter: FilterState) => void;
  setSelectedSession: (selectedSession: SessionSample | null) => void;
  setPromptPreviewEnabled: (promptPreviewEnabled: boolean) => void;
  setTestPanelOpen: (testPanelOpen: boolean) => void;
  setRawResultOpen: (rawResultOpen: boolean) => void;
  setTestResultSize: (testResultSize: TestResultSize | null) => void;
  applyDefinition: (
    definition: NormalizedEvaluatorDefinition,
    linkedRules?: LinkedRule[],
  ) => void;
};

export type EvaluatorSetupStoreState = {
  initialDefinition: NormalizedEvaluatorDefinition | undefined;
  type: EditableEvaluatorType;
  promptMessages: EvaluatorPromptMessage[];
  /** Stable client-only ids used by drag-and-drop; never persisted. */
  promptMessageIds: string[];
  questions: DecisionModelQuestionDraft[];
  expandedQuestionId: string | null;
  stateKeys: string[];
  sourceCode: string;
  sourceCodeLanguage: EvalTemplateSourceCodeLanguage;
  sourceCodeDrafts: Partial<Record<EvalTemplateSourceCodeLanguage, string>>;
  scoreOutput: ScoreOutputFormState;
  name: string;
  description: string;
  openSteps: Record<number, boolean>;
  variableFields: Record<string, VariableFieldState>;
  activeMapping: ActiveVariableMapping;
  modelPickerOpen: boolean;
  modelMode: "default" | "custom";
  defaultModel: JudgeModel | null;
  selectedModel: JudgeModel | null;
  modelParams: ModelConfig | null;
  hasChangedModelSelection: boolean;
  selectedObservation: SampleObservation | null;
  sampleFilter: FilterState;
  targetObject: EvaluatorTargetObject;
  traceSampleFilter: FilterState;
  sessionSampleFilter: FilterState;
  /** The user's pick. While it is null or no longer matches, the sample shows the newest matching session. */
  selectedSession: SessionSample | null;
  promptPreviewEnabled: boolean;
  testPanelOpen: boolean;
  rawResultOpen: boolean;
  /** Null while the test strip keeps its default height. */
  testResultSize: TestResultSize | null;
  actions: EvaluatorSetupStoreActions;
};

export type EvaluatorSetupStore = StoreApi<EvaluatorSetupStoreState>;

export const selectHasValidModel = (state: EvaluatorSetupStoreState) => {
  if (state.type === EvalTemplateTypeEnum.LLM_AS_JUDGE) {
    return Boolean(
      state.modelMode === "custom" ? state.selectedModel : state.defaultModel,
    );
  }
  if (state.type === EvalTemplateTypeEnum.DECISION_MODEL) {
    return Boolean(state.selectedModel);
  }
  return true;
};

/** An unedited starter prompt of a new judge follows the test target. */
function starterPromptForTarget(
  state: Pick<EvaluatorSetupStoreState, "initialDefinition" | "promptMessages">,
  targetObject: EvaluatorTargetObject,
) {
  const [message, ...rest] = state.promptMessages;
  const isUneditedStarter =
    state.initialDefinition?.type !== EvalTemplateTypeEnum.LLM_AS_JUDGE &&
    message?.role === "user" &&
    rest.length === 0 &&
    (message.content === DEFAULT_PROMPT ||
      message.content === DEFAULT_TRANSCRIPT_PROMPT);
  if (!isUneditedStarter) return state.promptMessages;
  return [
    {
      ...message,
      content: isTranscriptTargetObject(targetObject)
        ? DEFAULT_TRANSCRIPT_PROMPT
        : DEFAULT_PROMPT,
    },
  ];
}

function referencesStateKey(
  question: DecisionModelQuestionDraft,
  stateKeys: string[],
) {
  return [
    question.instructions,
    question.criteria.true,
    question.criteria.false,
    ...question.options.map((option) => option.description),
    ...question.levels.map((level) => level.description),
  ]
    .flatMap((text) => extractReferencedStateKeys(text))
    .some((key) => stateKeys.includes(key));
}

/** Untouched starter state keys of a new decision model follow the test target. */
function starterStateKeysForTarget(
  state: Pick<
    EvaluatorSetupStoreState,
    "initialDefinition" | "stateKeys" | "questions"
  >,
  targetObject: EvaluatorTargetObject,
) {
  const isUntouchedStarter =
    state.initialDefinition?.type !== EvalTemplateTypeEnum.DECISION_MODEL &&
    (isEqual(state.stateKeys, DEFAULT_STATE_KEYS) ||
      isEqual(state.stateKeys, DEFAULT_TRANSCRIPT_STATE_KEYS)) &&
    !state.questions.some((question) =>
      referencesStateKey(question, state.stateKeys),
    );
  if (!isUntouchedStarter) return state.stateKeys;
  return isTranscriptTargetObject(targetObject)
    ? DEFAULT_TRANSCRIPT_STATE_KEYS
    : DEFAULT_STATE_KEYS;
}

/** A new target drops the sample and resets every mapping to its saved field or the target's default. */
const targetChange = (
  state: EvaluatorSetupStoreState,
  targetObject: EvaluatorTargetObject,
) => {
  const promptMessages = starterPromptForTarget(state, targetObject);
  const stateKeys = starterStateKeysForTarget(state, targetObject);
  const savedFields =
    state.initialDefinition?.type === state.type
      ? buildInitialVariableFields(state.initialDefinition)
      : {};
  const transcriptField = isTranscriptTargetObject(targetObject)
    ? TRANSCRIPT_DEFAULT_FIELDS[targetObject]
    : null;
  return {
    targetObject,
    selectedObservation: null,
    activeMapping: null,
    promptMessages,
    stateKeys,
    variableFields: Object.fromEntries(
      prepareEvaluatorDraft({
        ...state,
        promptMessages,
        stateKeys,
      }).mappings.flatMap(({ variable }) => {
        const savedField = savedFields[variable];
        const savedForTarget =
          savedField &&
          (savedField.selectedColumnId === TRANSCRIPT_EVAL_COLUMN) ===
            isTranscriptTargetObject(targetObject);
        const field = savedForTarget ? savedField : transcriptField;
        return field ? [[variable, field]] : [];
      }),
    ),
  };
};

// An unedited starter of a new code evaluator follows the test target.
function starterForTarget(
  state: Pick<EvaluatorSetupStoreState, "initialDefinition">,
  sourceCodeLanguage: EvalTemplateSourceCodeLanguage,
  sourceCode: string | undefined,
  targetObject: EvaluatorTargetObject,
) {
  const isUneditedStarter =
    state.initialDefinition?.type !== EvalTemplateTypeEnum.CODE &&
    (sourceCode === undefined ||
      sourceCode === getDefaultCodeEvalSource(sourceCodeLanguage) ||
      sourceCode ===
        getDefaultCodeEvalSource(
          sourceCodeLanguage,
          EvalTargetObject.TRACE_TRANSCRIPT,
        ) ||
      sourceCode ===
        getDefaultCodeEvalSource(
          sourceCodeLanguage,
          EvalTargetObject.SESSION_TRANSCRIPT,
        ));
  return isUneditedStarter
    ? getDefaultCodeEvalSource(sourceCodeLanguage, targetObject)
    : (sourceCode ??
        getDefaultCodeEvalSource(sourceCodeLanguage, targetObject));
}

export function createEvaluatorSetupStore({
  initialEvaluator,
  initialSampleFilter,
  initialType,
  initialTargetObject,
  defaultModel = null,
}: {
  initialEvaluator: EvaluatorSetupDraft | null;
  initialSampleFilter?: FilterState;
  initialType?: EditableEvaluatorType;
  initialTargetObject?: EvaluatorTargetObject;
  defaultModel?: JudgeModel | null;
  mode: "create" | "edit";
}): EvaluatorSetupStore {
  const initialDefinition = initialEvaluator?.definition;
  const initialSourceCodeLanguage =
    initialDefinition?.type === "CODE"
      ? initialDefinition.sourceCodeLanguage
      : "TYPESCRIPT";

  const initialPromptMessages =
    initialDefinition?.type === "LLM_AS_JUDGE"
      ? initialDefinition.promptMessages
      : [{ role: "user" as const, content: DEFAULT_PROMPT }];
  const type =
    initialDefinition?.type ?? initialType ?? EvalTemplateTypeEnum.LLM_AS_JUDGE;
  const hasModelSelection =
    initialDefinition?.type === "LLM_AS_JUDGE" ||
    initialDefinition?.type === "DECISION_MODEL";
  const initialQuestions = buildInitialQuestions(initialDefinition);
  const targetObject =
    initialTargetObject && isTranscriptEvalType(type)
      ? initialTargetObject
      : EvalTargetObject.EVENT;
  const initialSourceCode =
    initialDefinition?.type === "CODE"
      ? initialDefinition.sourceCode
      : getDefaultCodeEvalSource(initialSourceCodeLanguage, targetObject);

  return createStore<EvaluatorSetupStoreState>((set) => ({
    initialDefinition,
    type,
    promptMessages: initialPromptMessages,
    promptMessageIds: initialPromptMessages.map(() => safeRandomUUID()),
    questions: initialQuestions,
    expandedQuestionId: initialQuestions[0]?.id ?? null,
    stateKeys: buildInitialStateKeys(initialDefinition, targetObject),
    sourceCode: initialSourceCode,
    sourceCodeLanguage: initialSourceCodeLanguage,
    sourceCodeDrafts: {
      ...(initialDefinition?.type === "CODE"
        ? initialEvaluator?.sourceCodeDrafts
        : undefined),
      [initialSourceCodeLanguage]: initialSourceCode,
    },
    scoreOutput: buildInitialScoreOutput(initialDefinition),
    name: initialEvaluator?.name ?? "",
    description: initialEvaluator?.description ?? "",
    openSteps: { 1: true, 2: true, 3: true },
    variableFields: buildInitialVariableFields(initialDefinition),
    activeMapping: null,
    modelPickerOpen: false,
    modelMode:
      (initialDefinition?.type === "LLM_AS_JUDGE" && initialDefinition.model) ||
      type === EvalTemplateTypeEnum.DECISION_MODEL
        ? "custom"
        : "default",
    defaultModel,
    selectedModel:
      hasModelSelection && initialDefinition.provider && initialDefinition.model
        ? {
            provider: initialDefinition.provider,
            model: initialDefinition.model,
          }
        : null,
    modelParams:
      initialDefinition?.type === "LLM_AS_JUDGE"
        ? initialDefinition.modelParams
        : null,
    hasChangedModelSelection: false,
    selectedObservation: null,
    sampleFilter: initialSampleFilter ?? [
      ...DEFAULT_OBSERVATION_FILTER_WHEN_REMAPPING,
    ],
    targetObject,
    traceSampleFilter: [],
    sessionSampleFilter: [],
    selectedSession: null,
    promptPreviewEnabled: false,
    testPanelOpen: true,
    rawResultOpen: false,
    testResultSize: null,
    actions: {
      setType: (type) =>
        set((state) => {
          if (type === state.type) return state;
          const target = (() => {
            if (!isTranscriptTargetObject(state.targetObject)) return {};
            // Types that cannot run on a transcript test on observations.
            if (!isTranscriptEvalType(type)) {
              return targetChange(state, EvalTargetObject.EVENT);
            }
            // On a transcript the mappings follow the type's variables.
            const { promptMessages, stateKeys, variableFields } = targetChange(
              { ...state, type },
              state.targetObject,
            );
            return { promptMessages, stateKeys, variableFields };
          })();
          if (type === EvalTemplateTypeEnum.DECISION_MODEL) {
            return {
              ...target,
              type,
              modelMode: "custom",
              selectedModel: null,
              modelParams: null,
            };
          }
          if (state.type === EvalTemplateTypeEnum.DECISION_MODEL) {
            return {
              ...target,
              type,
              modelMode: "default",
              selectedModel: null,
              modelParams: null,
            };
          }
          return {
            ...target,
            type,
            ...(type === EvalTemplateTypeEnum.CODE
              ? {
                  sourceCode: starterForTarget(
                    state,
                    state.sourceCodeLanguage,
                    state.sourceCode,
                    state.targetObject,
                  ),
                }
              : {}),
          };
        }),
      setQuestion: (question) =>
        set((state) => ({
          questions: state.questions.map((current) =>
            current.id === question.id ? question : current,
          ),
        })),
      addQuestion: (question) =>
        set((state) => ({
          questions: [...state.questions, question],
          expandedQuestionId: question.id,
        })),
      removeQuestion: (id) =>
        set((state) => ({
          questions: state.questions.filter((question) => question.id !== id),
          expandedQuestionId:
            state.expandedQuestionId === id ? null : state.expandedQuestionId,
        })),
      reorderQuestion: (fromIndex, toIndex) =>
        set((state) => ({
          questions: moveItem(state.questions, fromIndex, toIndex),
        })),
      setExpandedQuestionId: (expandedQuestionId) =>
        set({ expandedQuestionId }),
      addStateKey: () =>
        set((state) => {
          let index = state.stateKeys.length + 1;
          while (state.stateKeys.includes(`field_${index}`)) index += 1;
          const key = `field_${index}`;
          return {
            stateKeys: [...state.stateKeys, key],
            variableFields: {
              ...state.variableFields,
              [key]: { selectedColumnId: null, jsonSelector: null },
            },
            activeMapping: { variable: key, state: "renaming" },
          };
        }),
      renameStateKey: (key, next) =>
        set((state) => {
          if (
            key === next ||
            !state.stateKeys.includes(key) ||
            state.stateKeys.includes(next)
          ) {
            return state;
          }
          const current = state.variableFields[key] ?? {
            selectedColumnId: null,
            jsonSelector: null,
          };
          const fieldState = current.selectedColumnId
            ? current
            : {
                selectedColumnId: experimentTargetEvalVariableColumns.some(
                  (column) => column.id === next,
                )
                  ? next
                  : null,
                jsonSelector: null,
              };
          // Plain string replacement: the token is a literal, so no regex is
          // built from user input.
          const oldReference = `\`${key}\``;
          const nextReference = `\`${next}\``;
          return {
            stateKeys: state.stateKeys.map((current) =>
              current === key ? next : current,
            ),
            variableFields: Object.fromEntries(
              Object.entries(state.variableFields).map(([variable, value]) =>
                variable === key ? [next, fieldState] : [variable, value],
              ),
            ),
            questions: state.questions.map((question) => ({
              ...question,
              instructions: question.instructions.replaceAll(
                oldReference,
                nextReference,
              ),
            })),
            activeMapping: {
              variable: next,
              state: fieldState.selectedColumnId ? "preview" : "editing",
            },
          };
        }),
      removeStateKey: (key) =>
        set((state) => {
          return {
            stateKeys: state.stateKeys.filter((current) => current !== key),
            variableFields: Object.fromEntries(
              Object.entries(state.variableFields).filter(
                ([variable]) => variable !== key,
              ),
            ),
            activeMapping:
              state.activeMapping?.variable === key
                ? null
                : state.activeMapping,
          };
        }),
      setPromptMessage: (index, message) =>
        set((state) => {
          const promptMessages = state.promptMessages.map((current, i) =>
            i === index ? message : current,
          );
          return {
            promptMessages,
            variableFields: mapNewPromptVariables(state, message.content),
          };
        }),
      addPromptMessage: () =>
        set((state) => ({
          promptMessages: [
            ...state.promptMessages,
            { role: "user", content: "" },
          ],
          promptMessageIds: [...state.promptMessageIds, safeRandomUUID()],
        })),
      removePromptMessage: (index) =>
        set((state) => {
          if (state.promptMessages.length === 1) return state;
          const promptMessages = state.promptMessages.filter(
            (_, i) => i !== index,
          );
          return {
            promptMessages,
            promptMessageIds: state.promptMessageIds.filter(
              (_, i) => i !== index,
            ),
          };
        }),
      reorderPromptMessage: (fromIndex, toIndex) =>
        set((state) => {
          if (
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= state.promptMessages.length ||
            toIndex >= state.promptMessages.length
          )
            return state;

          const reorder = <T>(items: T[]) => {
            const result = [...items];
            const [item] = result.splice(fromIndex, 1);
            result.splice(toIndex, 0, item);
            return result;
          };
          const promptMessages = reorder(state.promptMessages);
          return {
            promptMessages,
            promptMessageIds: reorder(state.promptMessageIds),
          };
        }),
      setSourceCode: (sourceCode) =>
        set((state) => ({
          sourceCode,
          sourceCodeDrafts: {
            ...state.sourceCodeDrafts,
            [state.sourceCodeLanguage]: sourceCode,
          },
        })),
      setSourceCodeLanguage: (sourceCodeLanguage) =>
        set((state) => {
          const sourceCodeDrafts = {
            ...state.sourceCodeDrafts,
            [state.sourceCodeLanguage]: state.sourceCode,
          };

          return {
            sourceCodeLanguage,
            sourceCode: starterForTarget(
              state,
              sourceCodeLanguage,
              sourceCodeDrafts[sourceCodeLanguage],
              state.targetObject,
            ),
            sourceCodeDrafts,
          };
        }),
      setScoreOutput: (scoreOutput) => set({ scoreOutput }),
      setName: (name) => set({ name }),
      setDescription: (description) => set({ description }),
      setStepOpen: (step, open) =>
        set((state) => ({ openSteps: { ...state.openSteps, [step]: open } })),
      setVariableField: (variable, fieldState) =>
        set((state) => ({
          variableFields: { ...state.variableFields, [variable]: fieldState },
        })),
      setActiveMapping: (activeMapping) => set({ activeMapping }),
      setModelPickerOpen: (modelPickerOpen) => set({ modelPickerOpen }),
      setModelMode: (modelMode) =>
        set({ modelMode, hasChangedModelSelection: true }),
      setDefaultModel: (defaultModel) => set({ defaultModel }),
      selectModel: (selectedModel) =>
        set((state) => ({
          selectedModel,
          modelMode: "custom",
          hasChangedModelSelection: true,
          modelParams:
            state.selectedModel?.provider === selectedModel.provider &&
            state.selectedModel.model === selectedModel.model
              ? state.modelParams
              : null,
        })),
      configureModel: (selectedModel, modelParams) =>
        set({
          selectedModel,
          modelParams,
          modelMode: "custom",
          hasChangedModelSelection: true,
        }),
      setSelectedObservation: (selectedObservation) =>
        set({ selectedObservation }),
      setSampleFilter: (sampleFilter) => set({ sampleFilter }),
      setTargetObject: (targetObject) =>
        set((state) =>
          state.targetObject === targetObject
            ? state
            : {
                ...targetChange(state, targetObject),
                sourceCode: starterForTarget(
                  state,
                  state.sourceCodeLanguage,
                  state.sourceCode,
                  targetObject,
                ),
              },
        ),
      setTraceSampleFilter: (traceSampleFilter) => set({ traceSampleFilter }),
      setSessionSampleFilter: (sessionSampleFilter) =>
        set({ sessionSampleFilter }),
      setSelectedSession: (selectedSession) => set({ selectedSession }),
      setPromptPreviewEnabled: (promptPreviewEnabled) =>
        set({ promptPreviewEnabled }),
      setTestPanelOpen: (testPanelOpen) => set({ testPanelOpen }),
      setRawResultOpen: (rawResultOpen) => set({ rawResultOpen }),
      setTestResultSize: (testResultSize) => set({ testResultSize }),
      applyDefinition: (definition, linkedRules = []) =>
        set((state) => {
          if (definition.type === EvalTemplateTypeEnum.CODE) {
            return {
              initialDefinition: definition,
              type: definition.type,
              sourceCode: definition.sourceCode,
              sourceCodeLanguage: definition.sourceCodeLanguage,
              sourceCodeDrafts: {
                ...state.sourceCodeDrafts,
                [definition.sourceCodeLanguage]: definition.sourceCode,
              },
              activeMapping: null,
            };
          }

          const selectedModel =
            definition.provider && definition.model
              ? {
                  provider: definition.provider,
                  model: definition.model,
                }
              : null;
          const targetObject = targetForDefaultMapping(
            definition,
            isTranscriptTargetObject(state.targetObject)
              ? [{ enabled: true, targetObject: state.targetObject }]
              : linkedRules,
          );
          const target = {
            initialDefinition: definition,
            targetObject,
            selectedObservation:
              targetObject === state.targetObject
                ? state.selectedObservation
                : null,
          };

          if (definition.type === EvalTemplateTypeEnum.DECISION_MODEL) {
            const questions = questionsToDrafts(definition.questions);
            return {
              ...target,
              type: definition.type,
              questions,
              expandedQuestionId: questions[0]?.id ?? null,
              stateKeys: buildInitialStateKeys(definition, targetObject),
              variableFields: buildInitialVariableFields(definition),
              activeMapping: null,
              modelMode: "custom",
              selectedModel,
              modelParams: null,
              hasChangedModelSelection: true,
            };
          }

          return {
            ...target,
            type: definition.type,
            promptMessages: definition.promptMessages,
            promptMessageIds: definition.promptMessages.map(() =>
              safeRandomUUID(),
            ),
            scoreOutput: toScoreOutputFormState(definition.outputDefinition),
            variableFields: buildInitialVariableFields(definition),
            activeMapping: null,
            modelMode: selectedModel ? "custom" : "default",
            selectedModel,
            modelParams: selectedModel ? definition.modelParams : null,
            hasChangedModelSelection: true,
          };
        }),
    },
  }));
}
