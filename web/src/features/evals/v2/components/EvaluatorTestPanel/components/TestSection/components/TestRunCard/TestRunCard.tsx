import { TestRunButton } from "@/src/features/evals/v2/components/Evaluators/Testing/components/TestRunButton/TestRunButton";
import { useEvaluatorTestAvailability } from "@/src/features/evals/v2/hooks/useEvaluatorTestAvailability";
import { useEvaluatorSetupStore } from "@/src/features/evals/v2/store/evaluatorSetupStore/EvaluatorSetupStoreProvider";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";

export function TestRunCard({
  projectId,
  sessionWindow,
  onRunTest,
}: {
  projectId: string;
  sessionWindow: AbsoluteTimeRange;
  onRunTest: () => void;
}) {
  const selectedSampleLabel = useEvaluatorSetupStore((state) => {
    const observation = state.selectedObservation;
    return observation
      ? (observation.name ?? observation.traceName ?? observation.id)
      : null;
  });
  const disabledReason = useEvaluatorTestAvailability({
    projectId,
    sessionWindow,
  });

  return (
    <div className="bg-card text-card-foreground flex min-h-40 flex-col items-center justify-center gap-3 rounded-md border p-6 text-center">
      <TestRunButton
        isPending={false}
        disabledReason={disabledReason}
        onRun={onRunTest}
      />
      <p className="text-muted-foreground text-sm">
        {selectedSampleLabel
          ? `Sample: ${selectedSampleLabel}. Select a different row above to change it.`
          : "Select an observation above to use it as the test sample."}
      </p>
    </div>
  );
}
