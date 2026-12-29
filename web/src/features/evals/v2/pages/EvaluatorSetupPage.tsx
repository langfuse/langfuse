/* eslint-disable no-nested-ternary */
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/router";
import { StringParam, useQueryParam } from "use-query-params";
import { TRPCClientError } from "@trpc/client";
import { History, Trash2 } from "@langfuse/icons";
import {
  isEvaluatorBlockReasonRecoverableByDefinitionUpdate,
  isTranscriptTargetObject,
  type EvaluatorBlockReason,
  EvalTargetObject,
  type EvalTemplateType,
  type FilterState,
  type ObservationVariableMapping,
} from "@langfuse/shared";
import { useStore } from "zustand";
import { useShallow } from "zustand/react/shallow";
import Page from "@/src/components/layouts/Page";
import { TablePeekViewTraceDetail } from "@/src/components/table/peek/TablePeekViewTraceDetail";
import { Button } from "@/src/components/ui/button";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import useLocalStorage from "@/src/components/useLocalStorage";
import { ResizableSplitLayout } from "@/src/components/ui/ResizableSplitLayout";
import { EvaluatorVersionHistorySheet } from "../components/Evaluators/EvaluatorVersionHistorySheet/EvaluatorVersionHistorySheet";
import type { EvaluatorVersion } from "../components/Evaluators/EvaluatorVersionHistorySheet/types";
import { EvaluatorVersionConflictDialog } from "../components/Evaluators/EvaluatorVersionConflictDialog/EvaluatorVersionConflictDialog";
import { EvaluatorSetupEditor } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/EvaluatorSetupEditor";
import { getEvaluatorNameStep } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/evaluatorSetupSteps";
import { EvaluatorSetupFooter } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupFooter/EvaluatorSetupFooter";
import { SampleObservationSelectorContainer } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/SampleObservationSelectorContainer/SampleObservationSelectorContainer";
import { EvaluatorTestPanelContainer } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/EvaluatorTestPanelContainer/EvaluatorTestPanelContainer";
import { TraceSampleSelectorContainer } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/TraceSampleSelectorContainer/TraceSampleSelectorContainer";
import { SessionSampleSelectorContainer } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/SessionSampleSelectorContainer/SessionSampleSelectorContainer";
import { SampleScopeSwitcher } from "@/src/features/evals/v2/components/EvaluatorTestPanel/components/SampleScopeSwitcher/SampleScopeSwitcher";
import { applyFallbackDecisionModel } from "@/src/features/evals/v2/fns/evaluators/applyFallbackDecisionModel";
import { prepareEvaluatorDraft } from "@/src/features/evals/v2/fns/evaluators/prepareEvaluatorDraft";
import { prepareModernRuleVariableMapping } from "@/src/features/evals/v2/fns/variableMapping/prepareModernRuleVariableMapping";
import {
  type RuleNeedingOverride,
  rulesNeedingOverride,
  variableFieldsForTarget,
} from "@/src/features/evals/v2/fns/rules/transcriptAssignments";
import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { useFallbackDecisionModel } from "@/src/features/evals/v2/hooks/useFallbackDecisionModel";
import { useLinkedRuleTargetObject } from "@/src/features/evals/v2/hooks/useLinkedRuleTargetObject";
import type { LinkedTargetObject } from "@/src/features/evals/v2/fns/evaluators/targetForDefaultMapping";
import { useSampleTracePeekNavigation } from "@/src/features/evals/v2/hooks/useSampleTracePeekNavigation";
import { draftsToQuestions } from "@/src/features/evals/v2/fns/evaluators/decisionModelQuestions";
import type { NormalizedEvaluatorDefinition } from "../server/evaluators/evaluatorTypes";
import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { EvaluatorRefreshErrorBanner } from "@/src/features/evals/components/EvaluatorRefreshErrorBanner";
import type { EvaluatorRefreshError } from "@/src/features/evals/utils/evaluatorDetailLoadState";
import {
  formatReactivationError,
  shouldReportReactivationError,
} from "@/src/features/evals/utils/formatReactivationError";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { detailPageListKeys } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { TableHeaderControls } from "@/src/components/table/TableHeaderControls";
import { useTableDateRange } from "@/src/hooks/useTableDateRange";
import { toAbsoluteTimeRange } from "@/src/utils/date-range-utils";
import {
  createEvaluatorSetupStore,
  type EvaluatorSetupStore,
  type EvaluatorSetupStoreState,
  type EvaluatorTargetObject,
} from "@/src/features/evals/v2/store/evaluatorSetupStore/evaluatorSetupStore";
import { EvaluatorSetupStoreProvider } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import type { EvaluatorSetupDraft } from "@/src/features/evals/v2/types/templateGallery";
import { EvaluatorRuleRelationships } from "@/src/features/evals/v2/components/Rules/EvaluatorRuleRelationships/EvaluatorRuleRelationships";
import { DefaultModelChangeConfirmationDialog } from "@/src/features/evals/v2/components/Evaluators/ProjectDefaultModel/DefaultModelChangeConfirmationDialog";
import { useProjectDefaultModel } from "@/src/features/evals/v2/hooks/useProjectDefaultModel";
import { safeRandomUUID } from "@/src/utils/safe-random-uuid";
import { EvaluatorSavedDialogContainer } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSavedDialogContainer/EvaluatorSavedDialogContainer";
import { EVALUATOR_FILTER_EXPERIENCE_STORAGE_KEY } from "@/src/features/evals/v2/constants/evaluatorFilterExperience";
import type { EvaluatorFilterExperience } from "@/src/features/evals/v2/types/evaluatorFilterExperience";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { useProject } from "@/src/features/projects/hooks";
import { EvaluatorBlockedBanner } from "@/src/features/evals/v2/components/Evaluators/EvaluatorBlockedBanner/EvaluatorBlockedBanner";
import { EvaluatorSetupFeedbackBanner } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupFeedbackBanner/EvaluatorSetupFeedbackBanner";
import { useIsMobile } from "@/src/hooks/use-mobile";
import { prepareEvaluatorMetadataForSave } from "@/src/features/evals/v2/fns/prepareEvaluatorMetadataForSave";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useEvaluatorAlerts } from "@/src/features/evals/v2/hooks/useEvaluatorAlerts";
import { useCodeEvalSourceValidation } from "@/src/features/evals/hooks/useCodeEvalSourceValidation";
import { EvaluatorAlertButton } from "@/src/features/evals/v2/components/Evaluators/EvaluatorAlertButton/EvaluatorAlertButton";
import { toScoreOutputFormState } from "@/src/features/evals/v2/fns/scoreOutput/toScoreOutputFormState";
import { getFirstCodeEvaluatorScoreDataType } from "@/src/features/evals/v2/fns/evaluators/getFirstCodeEvaluatorScoreDataType";
import {
  getEvaluatorCreationAnalyticsProperties,
  getJudgePromptAnalyticsProperties,
  type EvaluatorCreationSource,
} from "@/src/features/evals/v2/fns/evaluators/getEvaluatorCreationAnalyticsProperties";
import { getFilterAnalyticsProperties } from "@/src/features/evals/v2/fns/getFilterAnalyticsProperties";
import { createEvalOnboardingAnalytics } from "@/src/features/evals/v2/fns/createEvalOnboardingAnalytics";
import { EvalOnboardingAnalyticsProvider } from "@/src/features/evals/v2/contexts/EvalOnboardingAnalyticsProvider";
import { isJudgeModelAvailable } from "@/src/features/evals/v2/judgeModel";
import type { SampleObservation } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";

type InitialEvaluator = {
  id: string;
  name: string;
  description: string | null;
  type: Exclude<EvalTemplateType, "FACET">;
  definition: NormalizedEvaluatorDefinition;
  blockedAt: Date | null;
  blockReason: EvaluatorBlockReason | null;
  blockMessage: string | null;
  sampleFilter?: FilterState;
};

/** @internal */
export function shouldOfferRuleAttachment(evaluator: {
  blockedAt: Date | null;
}) {
  return evaluator.blockedAt === null;
}

/** @internal */
export function applyEvaluatorSuggestion(
  suggestion: string | null,
  setSuggestion: (suggestion: string) => void,
) {
  if (!suggestion) return false;
  setSuggestion(suggestion);
  return true;
}

/** @internal */
export function getEvaluatorVersionDefinition(
  version: EvaluatorVersion,
): NormalizedEvaluatorDefinition {
  if (version.type === "FACET") {
    throw new Error("Facets cannot be edited as evaluators");
  }
  if (version.type === "CODE") {
    return {
      type: version.type,
      sourceCode: version.sourceCode ?? "",
      sourceCodeLanguage: version.sourceCodeLanguage ?? "TYPESCRIPT",
    };
  }

  type LlmEvaluatorDefinition = Extract<
    NormalizedEvaluatorDefinition,
    { type: "LLM_AS_JUDGE" }
  >;

  if (version.type === "DECISION_MODEL") {
    type DecisionModelDefinition = Extract<
      NormalizedEvaluatorDefinition,
      { type: "DECISION_MODEL" }
    >;
    return {
      type: version.type,
      questions: version.questions as DecisionModelDefinition["questions"],
      provider: version.provider ?? "",
      model: version.model ?? "",
      vars: version.vars,
      variableMapping:
        version.variableMapping as DecisionModelDefinition["variableMapping"],
    };
  }

  return {
    type: version.type,
    promptMessages: version.promptMessages!,
    provider: version.provider,
    model: version.model,
    modelParams: version.modelParams,
    vars: version.vars,
    variableMapping:
      version.variableMapping as LlmEvaluatorDefinition["variableMapping"],
    outputDefinition:
      version.outputDefinition as LlmEvaluatorDefinition["outputDefinition"],
  };
}

/** @internal */
export function restoreEvaluatorVersion({
  store,
  version,
  linkedTargetObject,
  resetTestState,
}: {
  store: EvaluatorSetupStore;
  version: EvaluatorVersion;
  linkedTargetObject?: LinkedTargetObject;
  resetTestState: () => void;
}) {
  store
    .getState()
    .actions.applyDefinition(
      getEvaluatorVersionDefinition(version),
      linkedTargetObject,
    );
  resetTestState();
}

/** The sample a test runs on for the setup's target, or null until one is picked. */
function toTestSample({
  targetObject,
  selectedSession,
  selectedObservation,
}: Pick<
  EvaluatorSetupStoreState,
  "targetObject" | "selectedSession" | "selectedObservation"
>) {
  if (targetObject === EvalTargetObject.SESSION_TRANSCRIPT) {
    return selectedSession
      ? {
          sessionId: selectedSession.sessionId,
          startTime: selectedSession.timestamp,
        }
      : null;
  }
  if (!selectedObservation?.traceId) return null;
  return {
    ...(targetObject === EvalTargetObject.TRACE_TRANSCRIPT
      ? {}
      : { observationId: selectedObservation.id }),
    traceId: selectedObservation.traceId,
    startTime: selectedObservation.startTime,
  };
}

export function EvaluatorSetupPage(
  props:
    | {
        mode: "create";
        projectId: string;
        initialDraft: EvaluatorSetupDraft | null;
        initialType: Exclude<EvalTemplateType, "FACET">;
        creationSource: EvaluatorCreationSource;
      }
    | {
        mode: "edit";
        projectId: string;
        initialEvaluator: InitialEvaluator;
        initialTargetObject?: EvaluatorTargetObject;
        refreshError?: {
          error: EvaluatorRefreshError;
          isRetrying: boolean;
          onRetry: () => void;
        } | null;
      },
) {
  const { projectId } = props;
  const isMobile = useIsMobile();
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const { organization } = useProject(projectId);
  const nameAIAssistanceAvailable =
    isLangfuseCloud && Boolean(organization?.aiFeaturesEnabled);
  const unavailableAIAssistance =
    isLangfuseCloud && organization && !organization.aiFeaturesEnabled
      ? ({ state: "aiFeaturesOff", organizationId: organization.id } as const)
      : ({ state: "unavailable" } as const);
  const initialEvaluator =
    props.mode === "edit" ? props.initialEvaluator : null;
  const initialDraft = props.mode === "create" ? props.initialDraft : null;
  const [evaluatorId] = useState(
    () => initialEvaluator?.id ?? safeRandomUUID(),
  );
  const router = useRouter();
  const utils = api.useUtils();
  const capture = useEvalCapture();
  const [filterExperience] = useLocalStorage<EvaluatorFilterExperience>(
    EVALUATOR_FILTER_EXPERIENCE_STORAGE_KEY,
    "query",
  );
  const canReactivate = useHasProjectAccess({
    projectId,
    scope: "evaluator:CUD",
  });
  const canReadRules = useHasProjectAccess({
    projectId,
    scope: "evaluationRule:read",
  });
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const evaluatorAlerts = useEvaluatorAlerts({
    scope: "evaluator",
    projectId,
    evaluatorId: initialEvaluator?.id ?? null,
  });
  const scoreDataType = (() => {
    if (initialEvaluator?.definition.type === "CODE") {
      return getFirstCodeEvaluatorScoreDataType(
        initialEvaluator.definition.sourceCode,
      );
    }
    if (initialEvaluator?.definition.type === "LLM_AS_JUDGE") {
      return toScoreOutputFormState(
        initialEvaluator.definition.outputDefinition,
      ).dataType;
    }
    return undefined;
  })();
  const projectDefaultModel = useProjectDefaultModel({
    projectId,
    source: "editor",
  });
  const [evaluatorSetupStore] = useState(() =>
    createEvaluatorSetupStore({
      initialEvaluator: initialEvaluator ?? initialDraft,
      initialSampleFilter: initialEvaluator?.sampleFilter,
      initialType: props.mode === "create" ? props.initialType : undefined,
      initialTargetObject:
        props.mode === "edit"
          ? props.initialTargetObject
          : initialDraft?.targetObject,
      defaultModel: projectDefaultModel.defaultModel,
      mode: props.mode,
    }),
  );
  const [onboardingAnalytics] = useState(() =>
    props.mode === "create"
      ? createEvalOnboardingAnalytics({
          capture,
          getEvaluatorType: () => evaluatorSetupStore.getState().type,
          getTargetObject: () => evaluatorSetupStore.getState().targetObject,
        })
      : null,
  );
  useEffect(() => {
    evaluatorSetupStore
      .getState()
      .actions.setDefaultModel(projectDefaultModel.defaultModel);
  }, [evaluatorSetupStore, projectDefaultModel.defaultModel]);
  const modelDraft = useStore(
    evaluatorSetupStore,
    useShallow((state) => ({
      type: state.type,
      modelMode: state.modelMode,
      defaultModel: state.defaultModel,
      selectedModel: state.selectedModel,
      hasChangedModelSelection: state.hasChangedModelSelection,
    })),
  );
  const effectiveDraftModel =
    modelDraft.type === "CODE"
      ? null
      : modelDraft.type === "LLM_AS_JUDGE" && modelDraft.modelMode === "default"
        ? modelDraft.defaultModel
        : modelDraft.selectedModel;
  const draftResolvesEvaluatorBlock = Boolean(
    initialEvaluator?.blockedAt &&
    isEvaluatorBlockReasonRecoverableByDefinitionUpdate(
      initialEvaluator.blockReason,
    ) &&
    !projectDefaultModel.connectionsPending &&
    isJudgeModelAvailable(
      effectiveDraftModel,
      projectDefaultModel.providerGroups,
    ) &&
    (modelDraft.hasChangedModelSelection ||
      initialEvaluator.blockReason === "DEFAULT_EVAL_MODEL_MISSING"),
  );
  const codeDraft = useStore(
    evaluatorSetupStore,
    useShallow((state) => ({
      type: state.type,
      sourceCode: state.sourceCode,
      sourceCodeLanguage: state.sourceCodeLanguage,
    })),
  );
  const codeValidation = useCodeEvalSourceValidation({
    projectId,
    enabled: codeDraft.type === "CODE",
    sourceCode: codeDraft.sourceCode,
    sourceCodeLanguage: codeDraft.sourceCodeLanguage,
  });
  const fallbackDecisionModel = useFallbackDecisionModel(
    projectId,
    modelDraft.type === "DECISION_MODEL",
  );
  // The default decision model arrives with the connection list. It is applied
  // on save, not stored, so it must not count as an edit.
  const getCurrentSnapshot = (state = evaluatorSetupStore.getState()) =>
    JSON.stringify({
      name: state.name.trim(),
      description: state.description.trim() || null,
      definition: prepareEvaluatorDraft(state).definition,
    });
  const initialSnapshot = useRef(getCurrentSnapshot());
  const testPanelOpen = useStore(
    evaluatorSetupStore,
    (state) => state.testPanelOpen,
  );
  const [testResult, setTestResult] = useState<unknown>(null);
  const [hasCompletedTestCall, setHasCompletedTestCall] = useState(false);
  const [lastTestRunCostUsd, setLastTestRunCostUsd] = useState<number | null>(
    null,
  );
  const hasRequestedName = useRef(false);
  const saveInFlightRef = useRef(false);
  const hasCreatedRef = useRef(false);
  const isMountedRef = useRef(true);
  const savedConfirmationTimerRef = useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  const [saveInFlight, setSaveInFlight] = useState(false);
  const [isRecentlySaved, setIsRecentlySaved] = useState(false);
  const [reactivationError, setReactivationError] = useState<string | null>(
    null,
  );
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (savedConfirmationTimerRef.current) {
        clearTimeout(savedConfirmationTimerRef.current);
      }
    };
  }, []);

  const showSavedConfirmation = () => {
    if (savedConfirmationTimerRef.current) {
      clearTimeout(savedConfirmationTimerRef.current);
    }
    setIsRecentlySaved(true);
    savedConfirmationTimerRef.current = setTimeout(() => {
      savedConfirmationTimerRef.current = null;
      setIsRecentlySaved(false);
    }, 2_500);
  };
  const [savedEvaluator, setSavedEvaluator] = useState<{
    id: string;
    name: string;
    type: EvalTemplateType;
    defaultVariableMapping: ObservationVariableMapping[];
    sampleFilter: FilterState;
    hasCompletedTestCall: boolean;
    testRunCostUsd: number | null;
    targetObject: EvaluatorTargetObject;
    rulesNeedingOverride: RuleNeedingOverride[];
  } | null>(null);
  const { timeRange, setTimeRange } = useTableDateRange(projectId);
  // Keep relative ranges stable across unrelated renders so the observations
  // query only changes when the selected range changes.
  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange),
    [timeRange],
  );
  const [, setObservationParam] = useQueryParam("observation", StringParam);
  const sampleTracePeekNavigation = useSampleTracePeekNavigation(projectId);
  const sampleTracePeekConfig = {
    itemType: "TRACE" as const,
    detailNavigationKey: detailPageListKeys.traces,
    ...sampleTracePeekNavigation,
  };
  const { linkedTargetObject } = useLinkedRuleTargetObject({
    projectId,
    evaluatorId: initialEvaluator?.id ?? "",
  });
  const versionHistory = api.evalsV2.versions.useInfiniteQuery(
    {
      projectId,
      evaluatorId: initialEvaluator?.id ?? "",
      limit: 50,
    },
    {
      enabled: Boolean(initialEvaluator && historyOpen),
      getNextPageParam: (lastPage) => lastPage.nextCursor,
    },
  );
  const versions: EvaluatorVersion[] = (
    versionHistory.data?.pages.flatMap((page) => page.data) ?? []
  ).map((version) => ({
    id: version.id,
    version: version.version,
    createdAt: version.createdAt,
    type: initialEvaluator?.type ?? "LLM_AS_JUDGE",
    sourceCode: version.sourceCode,
    sourceCodeLanguage: version.sourceCodeLanguage,
    promptMessages:
      initialEvaluator?.type === "CODE" ? null : version.promptMessages,
    provider: version.provider,
    model: version.model,
    modelParams: version.modelParams as EvaluatorVersion["modelParams"],
    vars: version.vars,
    variableMapping: version.variableMapping,
    outputDefinition: version.outputDefinition,
    questions: version.questions,
    createdByUser: version.createdByUser,
  }));

  const create = api.evalsV2.create.useMutation({
    meta: { toastOperation: "evaluator.save" },
  });
  const update = api.evalsV2.update.useMutation({
    meta: { toastOperation: "evaluator.save" },
  });
  const reactivate = api.evalsV2.reactivate.useMutation({
    onSuccess: async () => {
      setReactivationError(null);
      if (initialEvaluator) {
        await utils.evalsV2.get.invalidate({
          projectId,
          evaluatorId: initialEvaluator.id,
        });
      }
    },
    onError: (error) => {
      setReactivationError(formatReactivationError(error));
      if (shouldReportReactivationError(error)) {
        reportTrpcErrorWithoutToast(error, "evals");
      }
    },
  });
  const deleteEvaluator = api.evalsV2.delete.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator.delete"),
    onSuccess: async () => {
      capture("evaluators:delete", {
        source: "detail",
        evaluatorCount: 1,
        isAllMatching: false,
      });
      // oxlint-disable-next-line typescript/no-deprecated -- Destructive exit navigates back to the evaluators list.
      showSuccessToast({
        operation: "evaluator.delete",
        title: "Evaluator deleted",
        description: "The evaluator and all of its versions were deleted.",
      });
      await router.push(`/project/${projectId}/evals`);
    },
  });
  const testEvaluator = api.evalsV2.test.useMutation({
    onSuccess: (result) => {
      setTestResult(result);
      if ("executionTraceId" in result) setHasCompletedTestCall(true);
      if ("success" in result && result.success) {
        onboardingAnalytics?.completeStep({ stepName: "evaluator_tested" });
      }
      setLastTestRunCostUsd(
        "estimatedCostUsd" in result &&
          typeof result.estimatedCostUsd === "number"
          ? result.estimatedCostUsd
          : null,
      );
    },
    onError: (error) => {
      setTestResult({ requestError: error.message });
      trpcErrorToast(error, "evaluator.test");
    },
  });
  const suggestName = api.evalsV2.suggestName.useMutation();
  const suggestDescription = api.evalsV2.suggestDescription.useMutation();

  const getSuggestionDefinition = () => {
    const state = evaluatorSetupStore.getState();
    switch (state.type) {
      case "LLM_AS_JUDGE":
        return { type: state.type, promptMessages: state.promptMessages };
      case "CODE":
        return { type: state.type, sourceCode: state.sourceCode };
      case "DECISION_MODEL":
        return {
          type: state.type,
          questions: draftsToQuestions(state.questions) ?? [],
        };
    }
  };

  const generateNameSuggestion = async () => {
    if (!nameAIAssistanceAvailable) return null;
    return suggestName.mutateAsync({
      projectId,
      definition: getSuggestionDefinition(),
    });
  };

  const generateDescriptionSuggestion = async () => {
    if (!nameAIAssistanceAvailable) return null;
    return suggestDescription.mutateAsync({
      projectId,
      definition: getSuggestionDefinition(),
    });
  };

  const requestNameSuggestion = async (showFailureToast = false) => {
    hasRequestedName.current = true;
    try {
      const name = await generateNameSuggestion();
      const applied = applyEvaluatorSuggestion(
        name,
        evaluatorSetupStore.getState().actions.setName,
      );
      if (!applied && showFailureToast) {
        showErrorToast(
          "Couldn't generate an evaluator name",
          "Please enter a name manually.",
          {
            operation: "evaluator_name.generate",
            errorOrigin: "backend",
            errorCategory: "internal",
          },
        );
      }
    } catch (error) {
      if (!showFailureToast) throw error;
      showErrorToast(
        "Couldn't generate an evaluator name",
        "Please enter a name manually.",
        classifyTrpcToastError(error, "evaluator_name.generate"),
      );
    }
  };

  const requestDescriptionSuggestion = async () => {
    try {
      const description = await generateDescriptionSuggestion();
      const applied = applyEvaluatorSuggestion(
        description,
        evaluatorSetupStore.getState().actions.setDescription,
      );
      if (applied) return;
    } catch (error) {
      showErrorToast(
        "Couldn't generate an evaluator description",
        "Please enter a description manually.",
        classifyTrpcToastError(error, "evaluator_description.generate"),
      );
      return;
    }
    showErrorToast(
      "Couldn't generate an evaluator description",
      "Please enter a description manually.",
      {
        operation: "evaluator_description.generate",
        errorOrigin: "backend",
        errorCategory: "internal",
      },
    );
  };

  const setStepOpen = (step: number, open: boolean) => {
    const state = evaluatorSetupStore.getState();
    state.actions.setStepOpen(step, open);
    const isNameStep = step === getEvaluatorNameStep(state.type);
    if (
      nameAIAssistanceAvailable &&
      open &&
      isNameStep &&
      !state.name &&
      !hasRequestedName.current
    ) {
      requestNameSuggestion().catch((error) =>
        trpcErrorToast(error, "evaluator_name.generate"),
      );
    }
  };

  const close = async () => {
    await router.push(`/project/${projectId}/evals`);
  };
  const requestClose = (openDialog: () => void) => {
    const currentSnapshot = getCurrentSnapshot();
    if (currentSnapshot !== initialSnapshot.current) openDialog();
    else close().catch((error) => trpcErrorToast(error, "evaluator.navigate"));
  };

  const save = async (
    openVersionConflictDialog: (retry: () => Promise<void>) => void,
  ) => {
    if (saveInFlightRef.current || hasCreatedRef.current) return;
    saveInFlightRef.current = true;
    setSaveInFlight(true);
    setIsRecentlySaved(false);
    let showSavedOnComplete = false;
    try {
      let state = evaluatorSetupStore.getState();
      const metadata = await prepareEvaluatorMetadataForSave({
        currentName: state.name,
        currentDescription: state.description,
        generateName: nameAIAssistanceAvailable ? generateNameSuggestion : null,
        generateDescription:
          nameAIAssistanceAvailable && !initialEvaluator
            ? async () => {
                try {
                  return await generateDescriptionSuggestion();
                } catch (error) {
                  trpcErrorToast(error, "evaluator_description.generate");
                  return null;
                }
              }
            : null,
        setName: state.actions.setName,
        setDescription: state.actions.setDescription,
      });
      if (!metadata) {
        showErrorToast(
          "Evaluator name required",
          "We couldn't generate a name. Please enter one manually and try again.",
          {
            operation: "evaluator.save",
            errorOrigin: "frontend",
            errorCategory: "user_input",
          },
        );
        return;
      }
      state = evaluatorSetupStore.getState();
      if (state.type === "CODE") {
        const validatedSourceCode = state.sourceCode;
        const validatedSourceCodeLanguage = state.sourceCodeLanguage;
        const isValid = await codeValidation.validate({
          sourceCode: validatedSourceCode,
          sourceCodeLanguage: validatedSourceCodeLanguage,
        });
        state = evaluatorSetupStore.getState();
        if (
          !isValid ||
          state.type !== "CODE" ||
          state.sourceCode !== validatedSourceCode ||
          state.sourceCodeLanguage !== validatedSourceCodeLanguage
        ) {
          return;
        }
      }
      const { definition } = prepareEvaluatorDraft({
        ...applyFallbackDecisionModel(state, fallbackDecisionModel),
        variableFields: variableFieldsForTarget(
          state.targetObject,
          state.variableFields,
        ),
      });
      if (!definition) return;
      const { name, description } = metadata;
      const sampleFilter = {
        [EvalTargetObject.EVENT]: state.sampleFilter,
        [EvalTargetObject.TRACE_TRANSCRIPT]: state.traceSampleFilter,
        [EvalTargetObject.SESSION_TRANSCRIPT]: state.sessionSampleFilter,
      }[state.targetObject];
      const defaultVariableMapping = prepareModernRuleVariableMapping(
        definition.type === "CODE" ? undefined : definition.variableMapping,
        state.type,
      ).defaultVariableMapping;
      const offerRuleAttachment = (
        evaluator: { id: string },
        overrideRules: RuleNeedingOverride[] = [],
      ) => {
        setSavedEvaluator({
          id: evaluator.id,
          name,
          type: state.type,
          defaultVariableMapping,
          sampleFilter,
          hasCompletedTestCall,
          testRunCostUsd: lastTestRunCostUsd,
          targetObject: state.targetObject,
          rulesNeedingOverride: overrideRules,
        });
      };

      if (props.mode === "edit") {
        const evaluator = await update.mutateAsync({
          projectId,
          evaluatorId: props.initialEvaluator.id,
          name,
          description,
          definition,
        });
        capture("evaluators:update", {
          evaluatorType: state.type,
          targetObject: state.targetObject,
          filterExperience,
          ...getFilterAnalyticsProperties(sampleFilter),
          ...(definition.type === "LLM_AS_JUDGE"
            ? getJudgePromptAnalyticsProperties(definition.promptMessages)
            : {}),
        });
        initialSnapshot.current = getCurrentSnapshot(state);
        showSavedOnComplete = true;
        utils.evalsV2.get.setData(
          { projectId, evaluatorId: evaluator.id },
          (current) =>
            current
              ? {
                  ...current,
                  blockedAt: evaluator.blockedAt,
                  blockReason: evaluator.blockReason,
                  blockMessage: evaluator.blockMessage,
                }
              : current,
        );
        await utils.evalsV2.filterOptions.invalidate({ projectId });
        const findRulesNeedingOverride = async () => {
          if (
            !traceEvalsAvailable ||
            !canReadRules ||
            definition.type === "CODE"
          ) {
            return [];
          }
          // The save already succeeded, so a failed lookup only skips the warning.
          try {
            const assignments =
              await utils.evalsV2.rules.listRulesForEvaluator.fetch({
                projectId,
                evaluatorId: evaluator.id,
              });
            return rulesNeedingOverride(defaultVariableMapping, assignments);
          } catch {
            return [];
          }
        };
        const overrideRules = await findRulesNeedingOverride();
        // Saving on the target the evaluator opened on offers no new rule.
        const switchedToTranscript =
          isTranscriptTargetObject(state.targetObject) &&
          props.initialTargetObject !== state.targetObject;
        const needsSavedDialog =
          overrideRules.length > 0 || switchedToTranscript;
        if (shouldOfferRuleAttachment(evaluator) && needsSavedDialog) {
          offerRuleAttachment(evaluator, overrideRules);
          return;
        }
        const canonicalPath = `/project/${projectId}/evals/${evaluator.id}`;
        if (
          router.pathname !== "/project/[projectId]/evals/[evaluatorId]" ||
          router.query.evaluatorId !== evaluator.id
        ) {
          showSavedOnComplete = false;
          await router.push(canonicalPath);
        }
        return;
      }

      const evaluator = await create.mutateAsync({
        projectId,
        evaluatorId,
        name,
        description,
        definition,
      });
      hasCreatedRef.current = true;
      onboardingAnalytics?.completeStep({
        stepName: "evaluator_saved",
        isBlocked: !shouldOfferRuleAttachment(evaluator),
      });
      capture("evaluators:create", {
        ...getEvaluatorCreationAnalyticsProperties({
          evaluatorType: state.type,
          creationSource: props.creationSource,
          sourceCodeLanguage:
            state.type === "CODE" ? state.sourceCodeLanguage : undefined,
          variableMapping:
            definition.type === "LLM_AS_JUDGE"
              ? definition.variableMapping
              : undefined,
          promptMessages:
            definition.type === "LLM_AS_JUDGE"
              ? definition.promptMessages
              : undefined,
          evaluatorConfig:
            state.type === "LLM_AS_JUDGE"
              ? {
                  usesDefaultModel: state.modelMode === "default",
                  hasCustomModelParams:
                    state.modelMode === "custom" &&
                    Object.keys(state.modelParams ?? {}).length > 0,
                  scoreType: state.scoreOutput.dataType,
                }
              : undefined,
        }),
        targetObject: state.targetObject,
        filterExperience,
        ...getFilterAnalyticsProperties(sampleFilter),
      });
      initialSnapshot.current = getCurrentSnapshot(state);
      await utils.evalsV2.filterOptions.invalidate({ projectId });
      if (!shouldOfferRuleAttachment(evaluator)) {
        await router.push(`/project/${projectId}/evals/${evaluator.id}`);
        return;
      }
      offerRuleAttachment(evaluator);
    } catch (error) {
      hasCreatedRef.current = false;
      if (
        initialEvaluator &&
        error instanceof TRPCClientError &&
        error.data?.code === "CONFLICT"
      ) {
        openVersionConflictDialog(() => save(openVersionConflictDialog));
      } else {
        reportNonTrpcError(error, "evals");
      }
    } finally {
      saveInFlightRef.current = false;
      setSaveInFlight(false);
      if (showSavedOnComplete && isMountedRef.current) {
        showSavedConfirmation();
      }
    }
  };

  const discardConflictingChanges = async () => {
    if (!initialEvaluator) return;
    await utils.evalsV2.get.invalidate({
      projectId,
      evaluatorId: initialEvaluator.id,
    });
  };

  const runTest = () => {
    const state = evaluatorSetupStore.getState();
    const { definition } = prepareEvaluatorDraft({
      ...applyFallbackDecisionModel(state, fallbackDecisionModel),
      variableFields: variableFieldsForTarget(
        state.targetObject,
        state.variableFields,
      ),
    });
    const sample = toTestSample(state);
    if (!definition || !sample) return;
    capture("evaluators:test", {
      evaluatorType: state.type,
      targetObject: state.targetObject,
      isEditing: Boolean(initialEvaluator),
    });
    testEvaluator.mutate({ projectId, evaluatorId, definition, ...sample });
  };

  const reactivationDisabledReason = (() => {
    if (!canReactivate) {
      return "You don't have permission to reactivate this evaluator.";
    }
    if (initialEvaluator?.type === "CODE") {
      return "Code evaluators can't be reactivated with a model test. Update and save the evaluator instead.";
    }
    return null;
  })();

  const evaluatorEditor = (
    <DefaultModelChangeConfirmationDialog
      currentModel={projectDefaultModel.defaultModel}
      loading={projectDefaultModel.update.isPending}
      onConfirm={projectDefaultModel.update.confirmUpdate}
    >
      {({ openDialog }) => (
        <EvaluatorSetupEditor
          projectId={projectId}
          timeRange={absoluteTimeRange}
          isEditing={Boolean(initialEvaluator)}
          defaultModel={projectDefaultModel.defaultModel}
          providerGroups={projectDefaultModel.providerGroups}
          providerAdapters={projectDefaultModel.providerAdapters}
          connectionsPending={projectDefaultModel.connectionsPending}
          canSetProjectDefault={projectDefaultModel.canUpdate}
          onConfigureProviders={() => {
            onboardingAnalytics?.track(
              "eval:onboarding_llm_connection_tab_opened",
              {},
            );
            projectDefaultModel.openProviderSettings();
          }}
          onSetProjectDefault={(model) =>
            projectDefaultModel.update.requestUpdate(model, openDialog)
          }
          codeValidationResult={
            codeValidation.isPending ? null : codeValidation.validationResult
          }
          onStepOpenChange={setStepOpen}
          nameAIAssistance={
            !nameAIAssistanceAvailable
              ? unavailableAIAssistance
              : suggestName.isPending
                ? { state: "generating" }
                : {
                    state: "idle",
                    onGenerate: () => {
                      onboardingAnalytics?.track(
                        "eval:onboarding_ai_generate_requested",
                        { field: "name" },
                      );
                      requestNameSuggestion(true).catch((error) =>
                        trpcErrorToast(error, "evaluator_name.generate"),
                      );
                    },
                  }
          }
          descriptionAIAssistance={
            !nameAIAssistanceAvailable
              ? unavailableAIAssistance
              : suggestDescription.isPending
                ? { state: "generating" }
                : {
                    state: "idle",
                    // requestDescriptionSuggestion reports its own failures.
                    onGenerate: () => {
                      onboardingAnalytics?.track(
                        "eval:onboarding_ai_generate_requested",
                        { field: "description" },
                      );
                      requestDescriptionSuggestion();
                    },
                  }
          }
        />
      )}
    </DefaultModelChangeConfirmationDialog>
  );

  const resetTestState = () => {
    setTestResult(null);
    setHasCompletedTestCall(false);
    setLastTestRunCostUsd(null);
    evaluatorSetupStore.getState().actions.setRawResultOpen(false);
  };

  const openSampleTrace = (observation: SampleObservation) => {
    onboardingAnalytics?.track(
      "eval:onboarding_sample_observation_previewed",
      {},
    );
    if (observation.traceId) {
      sampleTracePeekNavigation.openPeek(observation.id, observation);
    }
  };

  const changeSampleTarget = (targetObject: EvaluatorTargetObject) => {
    const state = evaluatorSetupStore.getState();
    if (state.targetObject === targetObject) return;
    state.actions.setTargetObject(targetObject);
    capture("evaluators:test_target_changed", {
      targetObject,
      evaluatorType: state.type,
      isEditing: Boolean(initialEvaluator),
    });
    setObservationParam(undefined, "replaceIn");
    resetTestState();
  };

  const evaluatorTestPanel = (
    <EvaluatorTestPanelContainer
      projectId={projectId}
      timeRange={absoluteTimeRange}
      sampleSelector={
        <SampleObservationSelectorContainer
          projectId={projectId}
          timeRange={absoluteTimeRange}
          onOpenTrace={openSampleTrace}
        />
      }
      traceSampleSelector={
        <TraceSampleSelectorContainer
          projectId={projectId}
          timeRange={absoluteTimeRange}
          onOpenTrace={openSampleTrace}
        />
      }
      sessionSampleSelector={
        <SessionSampleSelectorContainer
          projectId={projectId}
          timeRange={absoluteTimeRange}
        />
      }
      heading={
        <SampleScopeSwitcher
          projectId={projectId}
          onTargetObjectChange={changeSampleTarget}
        />
      }
      testResult={testResult}
      testPending={testEvaluator.isPending}
      onRunTest={runTest}
    />
  );

  return (
    <EvaluatorSetupStoreProvider store={evaluatorSetupStore}>
      <DialogController<() => Promise<void>>
        onBeforeClose={() => !update.isPending}
        renderDialog={({ state: retrySave, closeDialog }) => (
          <EvaluatorVersionConflictDialog
            isOverriding={update.isPending}
            onDiscard={async () => {
              closeDialog();
              await discardConflictingChanges();
            }}
            onOverride={async () => {
              closeDialog();
              await retrySave();
            }}
          />
        )}
      >
        {({ openDialog: openVersionConflictDialog }) => (
          <Page
            headerProps={{
              title: initialEvaluator ? "Configure evaluator" : "New evaluator",
              breadcrumb: [
                { name: "Evaluators", href: `/project/${projectId}/evals` },
              ],
              actionButtonsRight: initialEvaluator ? (
                <div className="flex gap-2">
                  <EvaluatorRuleRelationships
                    projectId={projectId}
                    evaluatorId={initialEvaluator.id}
                    evaluatorName={initialEvaluator.name}
                    evaluatorType={initialEvaluator.type}
                    evaluatorDefaultVariableMapping={
                      initialEvaluator.definition.variableMapping
                    }
                  />
                  <EvaluatorAlertButton
                    scope="evaluator"
                    projectId={projectId}
                    evaluatorId={initialEvaluator.id}
                    evaluatorType={initialEvaluator.type}
                    scoreDataType={scoreDataType}
                    {...evaluatorAlerts}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    title="View version history"
                    onClick={() => {
                      capture("evaluators:version_history_interaction", {
                        action: "open",
                      });
                      setHistoryOpen(true);
                    }}
                  >
                    <History
                      size="base"
                      color="default"
                      __rawClassName="mr-2"
                    />
                    Version history
                  </Button>
                  <ConfirmationDialogController
                    title="Delete evaluator?"
                    text="This deletes the evaluator and its complete version history. This action cannot be undone."
                    confirmLabel="Delete evaluator"
                    variant="destructive"
                    loading={deleteEvaluator.isPending}
                    onConfirm={async () => {
                      await deleteEvaluator.mutateAsync({
                        projectId,
                        evaluatorId: initialEvaluator.id,
                      });
                    }}
                  >
                    {({ openDialog }) => (
                      <Button
                        type="button"
                        variant="outline"
                        title="Delete evaluator"
                        onClick={openDialog}
                      >
                        <Trash2 size="base" color="destructive" />
                      </Button>
                    )}
                  </ConfirmationDialogController>
                </div>
              ) : undefined,
            }}
          >
            <EvalOnboardingAnalyticsProvider value={onboardingAnalytics}>
              <div className="flex min-h-0 flex-1 flex-col">
                <TableHeaderControls
                  timeRange={timeRange}
                  setTimeRange={setTimeRange}
                />
                {traceEvalsAvailable ? <EvaluatorSetupFeedbackBanner /> : null}
                {props.mode === "edit" && props.refreshError ? (
                  <div className="mx-3 mt-3">
                    <EvaluatorRefreshErrorBanner
                      error={props.refreshError.error}
                      isRetrying={props.refreshError.isRetrying}
                      onRetry={props.refreshError.onRetry}
                    />
                  </div>
                ) : null}
                {initialEvaluator?.blockedAt && !draftResolvesEvaluatorBlock ? (
                  <div className="mx-3 mt-3">
                    <EvaluatorBlockedBanner
                      projectId={projectId}
                      blockedAt={initialEvaluator.blockedAt}
                      blockReason={initialEvaluator.blockReason}
                      blockMessage={initialEvaluator.blockMessage}
                      canReactivate={canReactivate}
                      reactivationPending={reactivate.isPending}
                      reactivationDisabledReason={reactivationDisabledReason}
                      reactivationError={reactivationError}
                      onReactivate={() => {
                        setReactivationError(null);
                        capture("evaluators:reactivate", {
                          blockReason:
                            initialEvaluator.blockReason ??
                            "EVAL_MODEL_CONFIG_INVALID",
                        });
                        reactivate.mutate({
                          projectId,
                          evaluatorId: initialEvaluator.id,
                        });
                      }}
                    />
                  </div>
                ) : null}
                {isMobile ? (
                  <div className="min-h-0 flex-1 overflow-y-auto">
                    <div>{evaluatorEditor}</div>
                    <div className="border-t [&>aside]:h-auto">
                      {evaluatorTestPanel}
                    </div>
                  </div>
                ) : (
                  <ResizableSplitLayout
                    className="h-auto min-h-0 flex-1"
                    primaryContent={evaluatorEditor}
                    secondaryContent={evaluatorTestPanel}
                    open={testPanelOpen}
                    defaultPrimarySize={50}
                    defaultSecondarySize={50}
                    minPrimarySize={30}
                    minSecondarySize="360px"
                    collapsedSecondarySize="48px"
                    onOpenChange={
                      evaluatorSetupStore.getState().actions.setTestPanelOpen
                    }
                    persistId="evaluator-test-panel"
                  />
                )}
                <ConfirmationDialogController
                  title="Discard unsaved changes?"
                  text="Your evaluator changes will be lost."
                  confirmLabel="Discard changes"
                  variant="destructive"
                  onConfirm={close}
                >
                  {({ openDialog }) => (
                    <EvaluatorSetupFooter
                      initialSnapshot={initialSnapshot.current}
                      isEditing={Boolean(initialEvaluator)}
                      isSaving={
                        saveInFlight ||
                        create.isPending ||
                        update.isPending ||
                        suggestName.isPending ||
                        suggestDescription.isPending
                      }
                      isRecentlySaved={isRecentlySaved}
                      nameAIAssistanceAvailable={nameAIAssistanceAvailable}
                      codeValidation={
                        codeDraft.type === "CODE"
                          ? {
                              isValid: codeValidation.isValid,
                              isPending: codeValidation.isPending,
                            }
                          : null
                      }
                      fallbackDecisionModel={fallbackDecisionModel}
                      onClose={() => requestClose(openDialog)}
                      onSave={() => save(openVersionConflictDialog)}
                    />
                  )}
                </ConfirmationDialogController>
              </div>
            </EvalOnboardingAnalyticsProvider>
            {initialEvaluator ? (
              <EvaluatorVersionHistorySheet
                open={historyOpen}
                onOpenChange={setHistoryOpen}
                evaluatorName={initialEvaluator.name}
                versions={versions}
                currentVersionId={versions[0]?.id ?? ""}
                defaultModel={projectDefaultModel.defaultModel}
                onVersionExpansionChange={(versionId) => {
                  capture("evaluators:version_history_interaction", {
                    action:
                      versionId === null
                        ? "collapse_version"
                        : "expand_version",
                  });
                }}
                onRestoreVersion={(version) => {
                  restoreEvaluatorVersion({
                    store: evaluatorSetupStore,
                    version,
                    linkedTargetObject,
                    resetTestState,
                  });
                  capture("evaluators:version_history_interaction", {
                    action: "restore_version",
                  });
                }}
                isLoading={versionHistory.isPending}
                hasMore={versionHistory.hasNextPage}
                isLoadingMore={versionHistory.isFetchingNextPage}
                onLoadMore={() => versionHistory.fetchNextPage()}
              />
            ) : null}
            <TablePeekViewTraceDetail
              {...sampleTracePeekConfig}
              projectId={projectId}
            />
            {savedEvaluator ? (
              <EvaluatorSavedDialogContainer
                projectId={projectId}
                evaluator={savedEvaluator}
                rulesNeedingOverride={savedEvaluator.rulesNeedingOverride}
                onboardingAnalytics={onboardingAnalytics}
                onDismiss={async () => {
                  await router.push(
                    `/project/${projectId}/evals/${savedEvaluator.id}`,
                  );
                }}
                onFinish={async () => {
                  await router.push(`/project/${projectId}/evals`);
                }}
              />
            ) : null}
          </Page>
        )}
      </DialogController>
    </EvaluatorSetupStoreProvider>
  );
}
