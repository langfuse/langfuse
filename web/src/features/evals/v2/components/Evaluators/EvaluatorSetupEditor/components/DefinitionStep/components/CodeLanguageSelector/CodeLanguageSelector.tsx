import { EvaluatorCodeLanguageSelector } from "@/src/features/evals/v2/components/Evaluators/Code/EvaluatorCodeLanguageSelector/EvaluatorCodeLanguageSelector";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";

export function CodeLanguageSelector() {
  const sourceCodeLanguage = useEvaluatorSetupStore(
    (state) => state.sourceCodeLanguage,
  );
  const setSourceCodeLanguage = useEvaluatorSetupStore(
    (state) => state.actions.setSourceCodeLanguage,
  );

  return (
    <EvaluatorCodeLanguageSelector
      value={sourceCodeLanguage}
      onValueChange={setSourceCodeLanguage}
    />
  );
}
