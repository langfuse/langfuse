import { TestRerunButton } from "@/src/features/evals/v2/components/Evaluators/Testing/components/TestRerunButton/TestRerunButton";
import { useEvaluatorTestAvailability } from "@/src/features/evals/v2/hooks/useEvaluatorTestAvailability";
import type { AbsoluteTimeRange } from "@/src/utils/date-range-utils";

export function TestRerunAction({
  projectId,
  sessionWindow,
  isPending,
  onRerun,
}: {
  projectId: string;
  sessionWindow: AbsoluteTimeRange;
  isPending: boolean;
  onRerun: () => void;
}) {
  const disabledReason = useEvaluatorTestAvailability({
    projectId,
    sessionWindow,
  });

  return (
    <TestRerunButton
      isPending={isPending}
      disabledReason={disabledReason}
      onRerun={onRerun}
    />
  );
}
