/* eslint-disable no-nested-ternary, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import {
  EvalTargetObject,
  TopicsTargetObject,
  type FilterState,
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
  RuleTargetObject,
} from "@/src/features/evals/v2/types/rules";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { useTargetMismatchCapture } from "@/src/features/evals/v2/hooks/useTargetMismatchCapture";
import { api } from "@/src/utils/api";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { useProject } from "@/src/features/projects/hooks";
import { prepareNameForSave } from "@/src/features/evals/v2/fns/prepareNameForSave";
import { getFilterAnalyticsProperties } from "@/src/features/evals/v2/fns/getFilterAnalyticsProperties";
import { traceTranscriptAssignments } from "@/src/features/evals/v2/fns/rules/traceTranscriptAssignments";
import { useCanViewTraceTranscriptsEvals } from "@/src/features/evals/transcriptEvalsAccess";
import { resolveInitialRuleFilters } from "./resolveInitialRuleFilters";

export function CreateRuleDialogContent({
  projectId,
  open,
  onOpenChange,
  evaluatorOptions,
  initialEvaluator,
  initialDraft,
  initialFilter,
  initialTargetObject,
  targetObject,
  lockScope,
  evaluatorSearch,
  successNotification,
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
  initialTargetObject?: RuleTargetObject;
  targetObject?:
    | Extract<EvalTargetObject, "event" | "experiment">
    | typeof TopicsTargetObject;
  lockScope?: boolean;
  evaluatorSearch: string;
  successNotification: "toast" | "none";
  onCreated?: () => void;
  onEvaluatorSearchChange: (search: string) => void;
}) {
  const capture = useEvalCapture();
  const utils = api.useUtils();
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const { organization } = useProject(projectId);
  const nameAIAssistanceAvailable =
    isLangfuseCloud && Boolean(organization?.aiFeaturesEnabled);
  const traceEvalsAvailable = useCanViewTraceTranscriptsEvals(projectId);
  const observationTargetObject =
    targetObject === TopicsTargetObject ? undefined : targetObject;
  const [ruleSetupStore] = useState(() => {
    const ruleTargetObject =
      traceEvalsAvailable &&
      (initialTargetObject === TopicsTargetObject ||
        targetObject === TopicsTargetObject)
        ? TopicsTargetObject
        : (observationTargetObject ?? EvalTargetObject.EVENT);
    const defaultFilterFor = (target: RuleTargetObject): FilterState =>
      resolveInitialRuleFilters(
        target === TopicsTargetObject && ruleTargetObject !== TopicsTargetObject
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
  const isTraceTranscript = currentTargetObject === TopicsTargetObject;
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
      targetObject:
        state.targetObject === TopicsTargetObject
          ? TopicsTargetObject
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

  const create = async () => {
    const draft = ruleSetupStore.getState();
    const rule =
      draft.targetObject === TopicsTargetObject
        ? await createTraceTranscriptRule.mutateAsync({
            projectId,
            name: draft.name.trim(),
            targetObject: TopicsTargetObject,
            filter: draft.filter,
            sampling: draft.sampling,
            enabled: true,
            evaluatorAssignments: traceTranscriptAssignments(draft.assignments),
          })
        : await createRule.mutateAsync({
            projectId,
            name: draft.name.trim(),
            filter: draft.filter,
            sampling: draft.sampling,
            enabled: true,
            ...(observationTargetObject
              ? { targetObject: observationTargetObject }
              : {}),
            evaluatorAssignments: draft.assignments.map((assignment) => ({
              evaluatorId: assignment.evaluatorId,
              variableMapping: assignment.variableMapping,
            })),
          });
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
    if (successNotification === "toast") {
      showSuccessToast({
        operation: "evaluation_rule.create",
        title: "Rule created",
        description: `${rule.name} is active.`,
      });
    }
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
              {isTraceTranscript
                ? "Select which traces should trigger this evaluator."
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
                  ? { state: "unavailable" }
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
            mutationPending={
              createRule.isPending || createTraceTranscriptRule.isPending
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
