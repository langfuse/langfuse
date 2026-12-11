import type { ComponentProps } from "react";
import { useShallow } from "zustand/react/shallow";

import type { AIAssistedInput } from "@/src/components/ui/AIAssistedInput";
import { NameStep } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/components/NameStep/NameStep";
import { getEvaluatorNameStep } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/evaluatorSetupSteps";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { useEvalOnboardingAnalytics } from "@/src/features/evals/v2/contexts/EvalOnboardingAnalyticsProvider";

export function NameStepContainer({
  nameAIAssistance,
  descriptionAIAssistance,
  onStepOpenChange,
}: {
  nameAIAssistance: ComponentProps<typeof AIAssistedInput>["aiAssistance"];
  descriptionAIAssistance: ComponentProps<
    typeof AIAssistedInput
  >["aiAssistance"];
  onStepOpenChange: (step: number, open: boolean) => void;
}) {
  const onboardingAnalytics = useEvalOnboardingAnalytics();
  const state = useEvaluatorSetupStore(
    useShallow((state) => {
      const step = getEvaluatorNameStep(state.type);
      return {
        step,
        variant:
          state.type === "DECISION_MODEL"
            ? ("decisionModel" as const)
            : ("default" as const),
        open: Boolean(state.openSteps[step]),
        name: state.name,
        description: state.description,
        actions: state.actions,
      };
    }),
  );

  return (
    <NameStep
      step={state.step}
      variant={state.variant}
      open={state.open}
      onOpenChange={(open) => onStepOpenChange(state.step, open)}
      name={state.name}
      onNameChange={(name) => {
        state.actions.setName(name);
        onboardingAnalytics?.completeStep({
          stepName: "evaluator_name_updated",
        });
      }}
      description={state.description}
      onDescriptionChange={state.actions.setDescription}
      nameAIAssistance={nameAIAssistance}
      descriptionAIAssistance={descriptionAIAssistance}
    />
  );
}
