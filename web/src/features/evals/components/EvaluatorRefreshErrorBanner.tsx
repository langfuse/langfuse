import { Banner } from "@/src/components/design-system/Banner/Banner";
import type { EvaluatorRefreshError } from "@/src/features/evals/utils/evaluatorDetailLoadState";

export function EvaluatorRefreshErrorBanner({
  error,
  isRetrying,
  onRetry,
}: {
  error: EvaluatorRefreshError;
  isRetrying: boolean;
  onRetry: () => void;
}) {
  return (
    <Banner
      variant="error"
      title={error.title}
      actions={[
        {
          text: "Retry",
          isLoading: isRetrying,
          onClick: onRetry,
        },
      ]}
    >
      {error.message}
    </Banner>
  );
}
