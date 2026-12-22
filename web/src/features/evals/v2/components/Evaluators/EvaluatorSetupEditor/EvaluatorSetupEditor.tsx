import type { ComponentProps } from "react";

import type { AIAssistedInput } from "@/src/components/ui/AIAssistedInput";
import { DefinitionStepContainer } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/components/DefinitionStep/components/DefinitionStepContainer/DefinitionStepContainer";
import { NameStepContainer } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/components/NameStep/components/NameStepContainer/NameStepContainer";
import { VariableMappingStepContainer } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/components/VariableMappingStep/components/VariableMappingStepContainer/VariableMappingStepContainer";
import type { JudgeModel } from "@/src/features/evals/v2/judgeModel";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import type { ProjectDefaultModelConfig } from "@/src/features/evals/v2/types/ProjectDefaultModelConfig";
import type { CodeEvalValidationResult } from "@/src/features/evals/utils/code-eval-template-validation";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";

export function EvaluatorSetupEditor({
  projectId,
  timeRange,
  isEditing,
  defaultModel,
  providerGroups,
  providerAdapters,
  connectionsPending,
  canSetProjectDefault,
  nameAIAssistance,
  descriptionAIAssistance,
  onStepOpenChange,
  onConfigureProviders,
  onSetProjectDefault,
  codeValidationResult,
}: {
  projectId: string;
  timeRange: AbsoluteTimeRange | null;
  isEditing: boolean;
  defaultModel: JudgeModel | null;
  providerGroups: Array<[string, string[]]>;
  providerAdapters: Record<string, LLMAdapter>;
  connectionsPending: boolean;
  canSetProjectDefault: boolean;
  nameAIAssistance: ComponentProps<typeof AIAssistedInput>["aiAssistance"];
  descriptionAIAssistance: ComponentProps<
    typeof AIAssistedInput
  >["aiAssistance"];
  onStepOpenChange: (step: number, open: boolean) => void;
  onConfigureProviders: () => void;
  onSetProjectDefault: (model: ProjectDefaultModelConfig) => void;
  codeValidationResult: CodeEvalValidationResult | null;
}) {
  const type = useEvaluatorSetupStore((state) => state.type);

  return (
    <div className="overflow-y-auto pt-4 pr-5 pb-6 pl-4">
      <DefinitionStepContainer
        projectId={projectId}
        timeRange={timeRange}
        isEditing={isEditing}
        defaultModel={defaultModel}
        providerGroups={providerGroups}
        providerAdapters={providerAdapters}
        connectionsPending={connectionsPending}
        canSetProjectDefault={canSetProjectDefault}
        onStepOpenChange={onStepOpenChange}
        onConfigureProviders={onConfigureProviders}
        onSetProjectDefault={onSetProjectDefault}
        codeValidationResult={codeValidationResult}
      />
      {type === "LLM_AS_JUDGE" || type === "DECISION_MODEL" ? (
        <VariableMappingStepContainer
          projectId={projectId}
          timeRange={timeRange}
          onStepOpenChange={onStepOpenChange}
        />
      ) : null}
      <NameStepContainer
        nameAIAssistance={nameAIAssistance}
        descriptionAIAssistance={descriptionAIAssistance}
        onStepOpenChange={onStepOpenChange}
      />
    </div>
  );
}
import type { LLMAdapter } from "@langfuse/shared";
