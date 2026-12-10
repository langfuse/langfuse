import { ScoreOutputConfiguration } from "@/src/features/evals/v2/components/Evaluators/Judges/ScoreOutputConfiguration/ScoreOutputConfiguration";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import { useEvalOnboardingAnalytics } from "@/src/features/evals/v2/contexts/EvalOnboardingAnalyticsProvider";

export function ScoreOutputEditor() {
  const scoreOutput = useEvaluatorSetupStore((state) => state.scoreOutput);
  const setScoreOutput = useEvaluatorSetupStore(
    (state) => state.actions.setScoreOutput,
  );
  const onboardingAnalytics = useEvalOnboardingAnalytics();

  return (
    <ScoreOutputConfiguration
      mode="editable"
      state={scoreOutput}
      onChange={(nextScoreOutput) => {
        setScoreOutput(nextScoreOutput);
        onboardingAnalytics?.completeStep({
          stepName: "score_output_modified",
        });
      }}
    />
  );
}
