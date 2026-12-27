import { ErrorPage } from "@/src/components/ErrorPage";
import {
  getEvaluatorLoadErrorKind,
  type EvaluatorLoadErrorKind,
  type EvaluatorLoadErrorLike,
} from "@/src/features/evals/utils/evaluatorDetailLoadState";

export function EvaluatorLoadErrorPage({
  backHref,
  error,
  errorKind,
  isRetrying = false,
  onRetry,
}: {
  backHref: string;
  error?: EvaluatorLoadErrorLike | null;
  errorKind?: EvaluatorLoadErrorKind;
  isRetrying?: boolean;
  onRetry?: () => void;
}) {
  const kind = errorKind ?? getEvaluatorLoadErrorKind(error);

  if (kind === "access_denied") {
    return (
      <ErrorPage
        title="Access denied"
        message="You don't have access to this evaluator."
        additionalButton={{
          label: "Back to evaluators",
          variant: "secondary",
          href: backHref,
        }}
      />
    );
  }

  if (kind === "not_found") {
    return (
      <ErrorPage
        title="Evaluator not found"
        message="This evaluator doesn't exist or has been deleted."
        additionalButton={{
          label: "Back to evaluators",
          variant: "primary",
          href: backHref,
        }}
      />
    );
  }

  return (
    <ErrorPage
      title="Couldn't load evaluator"
      message="Something went wrong while loading this evaluator. Please try again."
      additionalButtons={[
        ...(onRetry
          ? [
              {
                label: "Retry",
                variant: "primary" as const,
                isLoading: isRetrying,
                onClick: onRetry,
              },
            ]
          : []),
        {
          label: "Back to evaluators",
          variant: "secondary",
          href: backHref,
        },
      ]}
    />
  );
}
