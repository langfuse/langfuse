import { TestRerunButton } from "@/src/features/evals/v2/components/Evaluators/Testing/components/TestRerunButton/TestRerunButton";
import { useEvaluatorTestAvailability } from "@/src/features/evals/v2/hooks/useEvaluatorTestAvailability";

export function TestRerunAction({
  projectId,
  isPending,
  onRerun,
}: {
  projectId: string;
  isPending: boolean;
  onRerun: () => void;
}) {
  const disabledReason = useEvaluatorTestAvailability(projectId);

  return (
    <TestRerunButton
      isPending={isPending}
      disabledReason={disabledReason}
      onRerun={onRerun}
    />
  );
}
