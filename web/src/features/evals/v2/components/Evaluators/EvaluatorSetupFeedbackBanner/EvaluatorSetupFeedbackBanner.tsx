import { ArrowUpRight, X } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { DismissController } from "@/src/components/DismissController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

const FEEDBACK_URL = "https://github.com/orgs/langfuse/discussions/21450";

export function EvaluatorSetupFeedbackBanner() {
  const capture = usePostHogClientCapture();
  return (
    <DismissController
      id="evaluator-setup-feedback:v1"
      family="callouts"
      onDismiss={() => capture("evaluators:setup_feedback_dismiss")}
    >
      {({ onDismiss }) => (
        <div className="bg-light-blue text-dark-blue relative flex shrink-0 flex-wrap items-center justify-center gap-x-2 gap-y-0.5 border-b px-10 py-1 text-sm">
          <span className="text-foreground">
            We launched evaluation of traces. Tell us what works and what to
            improve.
          </span>
          <a
            href={FEEDBACK_URL}
            onClick={() => capture("evaluators:setup_feedback_click")}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-bold whitespace-nowrap hover:underline"
          >
            Give feedback
            <ArrowUpRight size="sm" aria-hidden />
          </a>
          <div className="absolute right-2 flex items-center">
            <IconButton
              icon={X}
              label="Dismiss"
              size="sm"
              onClick={onDismiss}
            />
          </div>
        </div>
      )}
    </DismissController>
  );
}
