/* eslint-disable no-nested-ternary, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import {
  EvalTargetObject,
  isTranscriptTargetObject,
  type FilterState,
  type ObservationEvalTargetObject,
} from "@langfuse/shared";
import { useRef, useState } from "react";
import { useStore } from "zustand";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { RuleSetup } from "@/src/features/evals/v2/components/Rules/RuleSetup/RuleSetup";
import { RuleFilterStep } from "@/src/features/evals/v2/components/Rules/RuleSetup/components/RuleFilterStep";
import { RuleDialogFooter } from "@/src/features/evals/v2/components/Rules/RuleDialogFooter/RuleDialogFooter";
import { createRuleSetupStore } from "@/src/features/evals/v2/stores/createRuleSetupStore";
import { RuleSetupStoreProvider } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";
import type {
  RuleDraft,
  RuleEvaluatorOption,
} from "@/src/features/evals/v2/types/rules";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { useSaveRuleIdleTime } from "@/src/features/evals/v2/hooks/useSaveRuleIdleTime";
import { useTargetMismatchCapture } from "@/src/features/evals/v2/hooks/useTargetMismatchCapture";
import { api } from "@/src/utils/api";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { useProject } from "@/src/features/projects/hooks";
import { prepareNameForSave } from "@/src/features/evals/v2/fns/prepareNameForSave";
import { getFilterAnalyticsProperties } from "@/src/features/evals/v2/fns/getFilterAnalyticsProperties";
import { transcriptAssignments } from "@/src/features/evals/v2/fns/rules/transcriptAssignments";
import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { useCanViewSessionEvals } from "@/src/features/evals/sessionEvalsAccess";
import { resolveInitialRuleFilters } from "./resolveInitialRuleFilters";
import { resolveInitialRuleTarget } from "./resolveInitialRuleTarget";

export function CreateRuleDialogContent({
  projectId,
  open,
  onOpenChange,
  evaluatorOptions,
  initialEvaluator,
  initialDraft,
  initialFilter,
  initialTargetObject,
  requestedTargetObject,
  lockScope,
  evaluatorSearch,
  onCreated,
  onEvaluatorSearchChange,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  evaluatorOptions: RuleEvaluatorOption[];
  initialEvaluator: RuleEvaluatorOption | undefined;
  initialDraft: RuleDraft | undefined;
  initialFilter: FilterState | undefined;
  initialTargetObject?: EvalTargetObject;
  requestedTargetObject?:
    | ObservationEvalTargetObject
    | typeof EvalTargetObject.TRACE_TRANSCRIPT
    | typeof EvalTargetObject.SESSION_TRANSCRIPT;
  lockScope?: boolean;
  evaluatorSearch: string;
  onCreated?: () => void;
  onEvaluatorSearchChange: (search: string) => void;
}) {
  const capture = useEvalCapture();
  const utils = api.useUtils();
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const { organization } = useProject(projectId);
  const nameAIAssistanceAvailable =
    isLangfuseCloud && Boolean(organization?.aiFeaturesEnabled);
  const unavailableAIAssistance =
    isLangfuseCloud && organization && !organization.aiFeaturesEnabled
      ? ({ state: "aiFeaturesOff", organizationId: organization.id } as const)
      : ({ state: "unavailable" } as const);
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const sessionEvalsAvailable = useCanViewSessionEvals(projectId);
  const observationTargetObject =
    requestedTargetObject === undefined ||
    isTranscriptTargetObject(requestedTargetObject)
      ? undefined
      : requestedTargetObject;
  const [ruleSetupStore] = useState(() => {
    const ruleTargetObject = resolveInitialRuleTarget({
      initialTargetObject,
      requestedTargetObject,
      traceEvalsAvailable,
      sessionEvalsAvailable,
    });
    const defaultFilterFor = (target: EvalTargetObject): FilterState =>
      resolveInitialRuleFilters(
        isTranscriptTargetObject(target) && target !== ruleTargetObject
          ? undefined
          : initialFilter,
        target,
      );
    return createRuleSetupStore(
      {
        name: initialDraft?.name ?? "",
        filter: initialDraft?.filter ?? defaultFilterFor(ruleTargetObject),
        sampling: initialDraft?.sampling ?? 1,
        assignments:
          initialDraft?.assignments ??
          (initialEvaluator
            ? [
                {
                  evaluatorId: initialEvaluator.id,
                  evaluatorName: initialEvaluator.name,
                  evaluatorType: initialEvaluator.type,
                  defaultVariableMapping:
                    initialEvaluator.defaultVariableMapping,
                  variableMapping: initialEvaluator.initialVariableMapping,
                },
              ]
            : []),
      },
      {
        targetObject: ruleTargetObject,
        defaultFilterFor: initialDraft ? undefined : defaultFilterFor,
      },
    );
  });
  const currentTargetObject = useStore(
    ruleSetupStore,
    (state) => state.targetObject,
  );
  useTargetMismatchCapture({
    store: ruleSetupStore,
    surface: "create_rule",
    targetObject: currentTargetObject,
  });
  const hasRequestedName = useRef(false);
  const suggestName = api.evalsV2.rules.suggestName.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator_rule_name.generate"),
  });

  const requestNameSuggestion = async () => {
    if (!nameAIAssistanceAvailable) return null;
    hasRequestedName.current = true;
    const state = ruleSetupStore.getState();
    const suggested = await suggestName.mutateAsync({
      projectId,
      filter: state.filter,
      sampling: state.sampling,
      targetObject: isTranscriptTargetObject(state.targetObject)
        ? state.targetObject
        : EvalTargetObject.EVENT,
    });
    const name = suggested?.trim() || null;
    if (name) state.actions.setName(name);
    return name;
  };
  const createRule = api.evalsV2.rules.create.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator_rule.create"),
  });
  const createTraceTranscriptRule =
    api.evalsV2.rules.createTraceTranscriptRule.useMutation({
      onError: (error) => trpcErrorToast(error, "evaluator_rule.create"),
    });
  const createSessionTranscriptRule =
    api.evalsV2.rules.createSessionTranscriptRule.useMutation({
      onError: (error) => trpcErrorToast(error, "evaluator_rule.create"),
    });

  const {
    saveIdleTime,
    isPending: idleTimePending,
    error: idleTimeError,
  } = useSaveRuleIdleTime(projectId);

  const create = async () => {
    const draft = ruleSetupStore.getState();
    await saveIdleTime(draft);
    const ruleInput = {
      projectId,
      name: draft.name.trim(),
      filter: draft.filter,
      sampling: draft.sampling,
      enabled: true,
    };
    if (draft.targetObject === EvalTargetObject.TRACE_TRANSCRIPT) {
      await createTraceTranscriptRule.mutateAsync({
        ...ruleInput,
        targetObject: EvalTargetObject.TRACE_TRANSCRIPT,
        evaluatorAssignments: transcriptAssignments(draft.assignments),
      });
    } else if (draft.targetObject === EvalTargetObject.SESSION_TRANSCRIPT) {
      await createSessionTranscriptRule.mutateAsync({
        ...ruleInput,
        targetObject: EvalTargetObject.SESSION_TRANSCRIPT,
        evaluatorAssignments: transcriptAssignments(draft.assignments),
      });
    } else {
      await createRule.mutateAsync({
        ...ruleInput,
        ...(observationTargetObject
          ? { targetObject: observationTargetObject }
          : {}),
        evaluatorAssignments: draft.assignments.map((assignment) => ({
          evaluatorId: assignment.evaluatorId,
          variableMapping: assignment.variableMapping,
        })),
      });
    }
    capture("evaluation_rules:create", {
      assignmentCount: draft.assignments.length,
      ...getFilterAnalyticsProperties(draft.filter),
      samplingPercent: Math.round(draft.sampling * 100),
      isEnabled: true,
      targetObject: draft.targetObject,
      evaluatorTypes: [
        ...new Set(draft.assignments.map(({ evaluatorType }) => evaluatorType)),
      ],
    });
    onCreated?.();
    await Promise.all([
      utils.evalsV2.rules.list.invalidate({ projectId }),
      utils.evalsV2.rules.filterOptions.invalidate({ projectId }),
      utils.evalsV2.list.invalidate({ projectId }),
      ...draft.assignments.map(({ evaluatorId }) =>
        utils.evalsV2.rules.listRulesForEvaluator.invalidate({
          projectId,
          evaluatorId,
        }),
      ),
    ]);
    onOpenChange(false);
  };

  const requestCreate = async () => {
    const draft = ruleSetupStore.getState();
    const name = await prepareNameForSave({
      currentName: draft.name,
      generateName: nameAIAssistanceAvailable ? requestNameSuggestion : null,
      setName: draft.actions.setName,
    });
    if (!name) return;
    await create();
  };

  return (
    <RuleSetupStoreProvider store={ruleSetupStore}>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          size="xl"
          className="max-w-6xl"
          closeOnInteractionOutside
        >
          <DialogHeader>
            <DialogTitle>New rule</DialogTitle>
            <DialogDescription>
              {currentTargetObject === EvalTargetObject.TRACE_TRANSCRIPT
                ? "Select which traces should trigger this evaluator."
                : currentTargetObject === EvalTargetObject.SESSION_TRANSCRIPT
                  ? "Select which sessions should trigger this evaluator."
                  : "Select which incoming tracing data should trigger evaluators."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <RuleSetup
              filterStep={
                <RuleFilterStep
                  projectId={projectId}
                  mode="create"
                  lockScope={lockScope}
                />
              }
              projectId={projectId}
              evaluatorOptions={evaluatorOptions}
              evaluatorSearch={evaluatorSearch}
              onEvaluatorSearchChange={onEvaluatorSearchChange}
              nameAIAssistance={
                !nameAIAssistanceAvailable
                  ? unavailableAIAssistance
                  : suggestName.isPending
                    ? { state: "generating" }
                    : {
                        state: "idle",
                        onGenerate: () =>
                          requestNameSuggestion().catch(() => undefined),
                      }
              }
              onNameStepOpenChange={(stepOpen) => {
                const state = ruleSetupStore.getState();
                if (
                  nameAIAssistanceAvailable &&
                  stepOpen &&
                  !state.name &&
                  !hasRequestedName.current
                ) {
                  requestNameSuggestion().catch(() => undefined);
                }
              }}
            />
          </DialogBody>
          <RuleDialogFooter
            saveError={idleTimeError}
            mutationPending={
              createRule.isPending ||
              createTraceTranscriptRule.isPending ||
              createSessionTranscriptRule.isPending ||
              idleTimePending
            }
            nameGenerationPending={suggestName.isPending}
            isEditing={false}
            canEdit
            nameAIAssistanceAvailable={nameAIAssistanceAvailable}
            onCancel={() => onOpenChange(false)}
            onSave={() => requestCreate().catch(() => undefined)}
          />
        </DialogContent>
      </Dialog>
    </RuleSetupStoreProvider>
  );
}
