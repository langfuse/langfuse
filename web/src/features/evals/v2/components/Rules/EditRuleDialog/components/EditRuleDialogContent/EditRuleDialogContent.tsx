/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import {
  EvalTemplateType,
  isTranscriptTargetObject,
  observationVariableMappingList,
  singleFilterList,
} from "@langfuse/shared";
import { useState } from "react";
import { DialogBody } from "@/src/components/ui/dialog";
import { RuleDialogFooter } from "@/src/features/evals/v2/components/Rules/RuleDialogFooter/RuleDialogFooter";
import { RuleSetup } from "@/src/features/evals/v2/components/Rules/RuleSetup/RuleSetup";
import { RuleFilterStep } from "@/src/features/evals/v2/components/Rules/RuleSetup/components/RuleFilterStep";
import {
  createRuleSetupStore,
  hasRuleChanges,
} from "@/src/features/evals/v2/stores/createRuleSetupStore";
import { RuleSetupStoreProvider } from "@/src/features/evals/v2/stores/RuleSetupStoreProvider";
import { prepareModernRuleVariableMapping } from "@/src/features/evals/v2/fns/variableMapping/prepareModernRuleVariableMapping";
import type { RuleEvaluatorOption } from "@/src/features/evals/v2/types/rules";
import { useEvalCapture } from "@/src/features/evals/v2/hooks/useEvalCapture";
import { useSaveRuleIdleTime } from "@/src/features/evals/v2/hooks/useSaveRuleIdleTime";
import { useTargetMismatchCapture } from "@/src/features/evals/v2/hooks/useTargetMismatchCapture";
import { api, type RouterOutputs } from "@/src/utils/api";
import { trpcErrorToast } from "@/src/utils/trpcErrorToast";
import { getFilterAnalyticsProperties } from "@/src/features/evals/v2/fns/getFilterAnalyticsProperties";
import { transcriptAssignments } from "@/src/features/evals/v2/fns/rules/transcriptAssignments";

type Rule = RouterOutputs["evalsV2"]["rules"]["get"];

export function EditRuleDialogContent({
  projectId,
  rule,
  evaluatorOptions,
  evaluatorSearch,
  onEvaluatorSearchChange,
  hasWriteAccess,
  onClose,
}: {
  projectId: string;
  rule: Rule;
  evaluatorOptions: RuleEvaluatorOption[];
  evaluatorSearch: string;
  onEvaluatorSearchChange: (search: string) => void;
  hasWriteAccess: boolean;
  onClose: () => void;
}) {
  const capture = useEvalCapture();
  const utils = api.useUtils();
  const [ruleSetupStore] = useState(() =>
    createRuleSetupStore(
      {
        name: rule.name,
        filter: singleFilterList.catch([]).parse(rule.filter),
        sampling: rule.sampling,
        assignments: rule.assignments.map((assignment) => {
          const preparedDefault = prepareModernRuleVariableMapping(
            assignment.evaluator.latestVersion?.variableMapping,
            assignment.evaluator.type,
          );
          return {
            evaluatorId: assignment.evaluator.id,
            evaluatorName: assignment.evaluator.name,
            evaluatorType: assignment.evaluator.type,
            defaultVariableMapping: preparedDefault.defaultVariableMapping,
            variableMapping:
              assignment.evaluator.type === EvalTemplateType.CODE ||
              assignment.variableMapping == null
                ? preparedDefault.initialVariableMapping
                : observationVariableMappingList
                    .catch([])
                    .parse(assignment.variableMapping),
          };
        }),
      },
      { targetObject: rule.targetObject },
    ),
  );
  useTargetMismatchCapture({
    store: ruleSetupStore,
    surface: "edit_rule",
    targetObject: rule.targetObject,
  });
  const update = api.evalsV2.rules.update.useMutation({
    onError: (error) => trpcErrorToast(error, "evaluator_rule.update"),
  });

  const {
    saveIdleTime,
    isPending: idleTimePending,
    error: idleTimeError,
  } = useSaveRuleIdleTime(projectId);

  const save = async () => {
    const draft = ruleSetupStore.getState();
    await saveIdleTime(draft);
    if (!hasRuleChanges(draft)) {
      onClose();
      return;
    }
    const initialIds = new Set(
      rule.assignments.map((assignment) => assignment.evaluator.id),
    );
    const nextIds = new Set(
      draft.assignments.map((assignment) => assignment.evaluatorId),
    );
    const attachedTypes = draft.assignments
      .filter((assignment) => !initialIds.has(assignment.evaluatorId))
      .map(({ evaluatorType }) => evaluatorType);
    const detachedTypes = rule.assignments
      .filter((assignment) => !nextIds.has(assignment.evaluator.id))
      .map(({ evaluator }) => evaluator.type);
    await update.mutateAsync({
      projectId,
      ruleId: rule.id,
      name: draft.name.trim(),
      filter: draft.filter,
      sampling: draft.sampling,
      evaluatorMappings: isTranscriptTargetObject(rule.targetObject)
        ? transcriptAssignments(draft.assignments)
        : draft.assignments.map((assignment) => ({
            evaluatorId: assignment.evaluatorId,
            variableMapping: assignment.variableMapping,
          })),
    });
    capture("evaluation_rules:update", {
      assignmentCount: draft.assignments.length,
      ...getFilterAnalyticsProperties(draft.filter),
      samplingPercent: Math.round(draft.sampling * 100),
      isEnabled: rule.enabled,
      targetObject: rule.targetObject,
      evaluatorTypes: [
        ...new Set(draft.assignments.map(({ evaluatorType }) => evaluatorType)),
      ],
    });
    if (attachedTypes.length > 0) {
      capture("evaluation_rules:attach_evaluator", {
        evaluatorCount: attachedTypes.length,
        source: "rule_detail",
        targetObject: rule.targetObject,
        evaluatorTypes: [...new Set(attachedTypes)],
      });
    }
    if (detachedTypes.length > 0) {
      capture("evaluation_rules:detach_evaluator", {
        evaluatorCount: detachedTypes.length,
        source: "rule_detail",
        targetObject: rule.targetObject,
        evaluatorTypes: [...new Set(detachedTypes)],
      });
    }
    await Promise.all([
      utils.evalsV2.rules.list.invalidate({ projectId }),
      utils.evalsV2.rules.filterOptions.invalidate({ projectId }),
      utils.evalsV2.rules.get.invalidate({ projectId, ruleId: rule.id }),
      utils.evalsV2.list.invalidate({ projectId }),
    ]);
    onClose();
  };

  return (
    <RuleSetupStoreProvider store={ruleSetupStore}>
      <DialogBody>
        <fieldset disabled={!hasWriteAccess} className="contents">
          <RuleSetup
            filterStep={<RuleFilterStep projectId={projectId} mode="edit" />}
            projectId={projectId}
            evaluatorOptions={evaluatorOptions}
            evaluatorSearch={evaluatorSearch}
            onEvaluatorSearchChange={onEvaluatorSearchChange}
            nameAIAssistance={{ state: "unavailable" }}
            onNameStepOpenChange={() => undefined}
          />
        </fieldset>
      </DialogBody>
      <RuleDialogFooter
        saveError={idleTimeError}
        mutationPending={update.isPending || idleTimePending}
        nameGenerationPending={false}
        isEditing
        canEdit={hasWriteAccess}
        nameAIAssistanceAvailable={false}
        onCancel={onClose}
        onSave={() => save().catch(() => undefined)}
      />
    </RuleSetupStoreProvider>
  );
}
