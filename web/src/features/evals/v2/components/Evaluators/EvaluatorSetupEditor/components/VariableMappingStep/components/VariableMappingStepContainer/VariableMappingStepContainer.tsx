import { useShallow } from "zustand/react/shallow";

import { VariableMappingStep } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/components/VariableMappingStep/VariableMappingStep";
import { VariableMappingEditorContainer } from "@/src/features/evals/v2/components/Evaluators/EvaluatorSetupEditor/components/VariableMappingStep/components/VariableMappingEditorContainer/VariableMappingEditorContainer";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

export function VariableMappingStepContainer({
  projectId,
  onStepOpenChange,
}: {
  projectId: string;
  onStepOpenChange: (step: number, open: boolean) => void;
}) {
  const { open, type } = useEvaluatorSetupStore(
    useShallow((state) => ({
      open: Boolean(state.openSteps[2]),
      type: state.type,
    })),
  );

  return (
    <VariableMappingStep
      open={open}
      variant={type === "DECISION_MODEL" ? "state" : "variables"}
      onOpenChange={(open) => onStepOpenChange(2, open)}
      mappingEditor={<VariableMappingEditorContainer projectId={projectId} />}
    />
  );
}
