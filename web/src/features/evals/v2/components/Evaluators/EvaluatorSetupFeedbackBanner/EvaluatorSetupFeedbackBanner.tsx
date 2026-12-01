import { MessageSquare } from "@langfuse/icons";
import { Callout } from "@/src/components/design-system/Callout/Callout";
import { DismissController } from "@/src/components/DismissController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

const FEEDBACK_URL = "https://github.com/orgs/langfuse/discussions";

export function EvaluatorSetupFeedbackBanner() {
  const capture = usePostHogClientCapture();
  return (
    <DismissController
      id="evaluator-setup-feedback:v1"
      family="callouts"
      onDismiss={() => capture("evaluators:setup_feedback_dismiss")}
    >
      {({ onDismiss }) => (
        <div className="mx-3 mt-3">
          <Callout
            variant="info"
            align="middle"
            icon={MessageSquare}
            actions={[
              {
                type: "link",
                label: "Give feedback",
                href: FEEDBACK_URL,
                onClick: () => capture("evaluators:setup_feedback_click"),
              },
            ]}
            onDismiss={onDismiss}
          >
            <span>
              <span className="font-bold">
                We redesigned the evaluator setup.
              </span>{" "}
              Tell us what works and what to improve.
            </span>
          </Callout>
        </div>
      )}
    </DismissController>
  );
}
