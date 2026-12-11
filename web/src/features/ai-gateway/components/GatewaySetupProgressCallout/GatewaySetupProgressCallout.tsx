import { Callout } from "@/src/components/design-system/Callout/Callout";
import { Progress } from "@/src/components/design-system/Progress/Progress";
import type { GatewaySetupCompletionStep } from "@/src/features/ai-gateway/fns/getGatewaySetupCompletion";

const NEXT_STEP_LABELS: Record<GatewaySetupCompletionStep, string> = {
  ingestion: "choose how gateway traffic is recorded",
  credential: "add a provider connection",
  budgets: "set spend budgets",
  api_key: "create your own key",
};

export type GatewaySetupProgressCalloutProps = {
  completedCount: number;
  totalCount: number;
  nextStep: GatewaySetupCompletionStep | null;
  /** The gateway Overview, where the setup guide opens. */
  href: string;
  onContinue: () => void;
  onDismiss: () => void;
};

/** Asks a gateway manager to finish a setup that was started. */
export function GatewaySetupProgressCallout({
  completedCount,
  totalCount,
  nextStep,
  href,
  onContinue,
  onDismiss,
}: GatewaySetupProgressCalloutProps) {
  return (
    <Callout
      variant="info"
      align="middle"
      actions={[
        {
          type: "link",
          label: "Continue setup",
          href,
          onClick: onContinue,
        },
      ]}
      onDismiss={onDismiss}
    >
      <div className="flex flex-col gap-2">
        <p>
          <span className="font-bold">Finish setting up AI Gateway.</span>{" "}
          {completedCount} of {totalCount} steps done
          {nextStep ? `. Next: ${NEXT_STEP_LABELS[nextStep]}.` : "."}
        </p>
        <div className="w-64 max-w-full">
          <Progress value={(completedCount / totalCount) * 100} />
        </div>
      </div>
    </Callout>
  );
}
