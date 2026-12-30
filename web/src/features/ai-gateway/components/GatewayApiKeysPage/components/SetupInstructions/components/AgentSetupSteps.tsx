import { use, useId, useState } from "react";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ExpandToggle } from "@/src/components/design-system/ExpandToggle/ExpandToggle";
import {
  Stepper,
  type RichDescription,
} from "@/src/components/design-system/Stepper/Stepper";
import { StepDownloadSection } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/components/StepDownloadSection/StepDownloadSection";
import { GatewaySecretKeyContext } from "@/src/features/ai-gateway/components/GatewayApiKeysPage/components/SetupInstructions/contexts/gatewaySecretKeyContext";
import { GATEWAY_KEY_PLACEHOLDER } from "@/src/features/ai-gateway/constants/agentSetupInstructions";
import type {
  AgentSetupInstructions,
  AgentSetupStep,
} from "@/src/features/ai-gateway/types/agentSetupInstructions";
import { StepCodeSection } from "./StepCodeSection";

const REPLACE_KEY_HINT = `Replace ${GATEWAY_KEY_PLACEHOLDER} with your gateway key.`;

type AgentSetupStepsProps = {
  instructions: AgentSetupInstructions;
  onAfterStepCopy?: (stepNumber: number) => void;
  onAfterStepDownload?: (hasSecretKey: boolean) => void;
};

export function AgentSetupSteps({
  instructions,
  onAfterStepCopy,
  onAfterStepDownload,
}: AgentSetupStepsProps) {
  const secretKey = use(GatewaySecretKeyContext)?.value;

  return (
    <div className="flex flex-col gap-3">
      {instructions.warning ? (
        <Banner variant="warning">{instructions.warning}</Banner>
      ) : null}
      <StepList
        steps={instructions.steps}
        secretKey={secretKey}
        onAfterStepCopy={onAfterStepCopy}
        onAfterStepDownload={onAfterStepDownload}
      />
      {instructions.fallback ? (
        <FallbackSteps
          fallback={instructions.fallback}
          secretKey={secretKey}
          onAfterStepCopy={onAfterStepCopy}
          onAfterStepDownload={onAfterStepDownload}
        />
      ) : null}
    </div>
  );
}

function StepList({
  steps,
  secretKey,
  onAfterStepCopy,
  onAfterStepDownload,
}: {
  steps: AgentSetupStep[];
  secretKey: string | undefined;
  onAfterStepCopy?: (stepNumber: number) => void;
  onAfterStepDownload?: (hasSecretKey: boolean) => void;
}) {
  return (
    <div className="flex flex-col">
      {steps.map((step, index) => (
        <StepItem
          key={step.title}
          step={step}
          stepNumber={index + 1}
          secretKey={secretKey}
          onAfterStepCopy={onAfterStepCopy}
          onAfterStepDownload={onAfterStepDownload}
        />
      ))}
    </div>
  );
}

function StepItem({
  step,
  stepNumber,
  secretKey,
  onAfterStepCopy,
  onAfterStepDownload,
}: {
  step: AgentSetupStep;
  stepNumber: number;
  secretKey: string | undefined;
  onAfterStepCopy?: (stepNumber: number) => void;
  onAfterStepDownload?: (hasSecretKey: boolean) => void;
}) {
  const handleAfterCopy = () => onAfterStepCopy?.(stepNumber);
  const handleAfterDownload = () =>
    onAfterStepDownload?.(
      Boolean(secretKey) &&
        Boolean(step.download?.content.includes(GATEWAY_KEY_PLACEHOLDER)),
    );

  return (
    <Stepper
      number={stepNumber}
      title={step.title}
      description={describeStep(step, secretKey)}
      variant="outline"
      size="sm"
      isCollapsible={false}
      compactBottomSpacing
    >
      {step.code !== undefined ? (
        <StepCodeSection
          code={step.code}
          language={step.language}
          onAfterCopy={handleAfterCopy}
        />
      ) : null}
      {step.download !== undefined ? (
        <StepDownloadSection
          download={step.download}
          secretKey={secretKey}
          onAfterDownload={handleAfterDownload}
        />
      ) : null}
    </Stepper>
  );
}

function FallbackSteps({
  fallback,
  secretKey,
  onAfterStepCopy,
  onAfterStepDownload,
}: {
  fallback: NonNullable<AgentSetupInstructions["fallback"]>;
  secretKey: string | undefined;
  onAfterStepCopy?: (stepNumber: number) => void;
  onAfterStepDownload?: (hasSecretKey: boolean) => void;
}) {
  const [isExpanded, setIsExpanded] = useState(false);
  const contentId = useId();

  return (
    <div className="flex flex-col items-start gap-3">
      <ExpandToggle
        expanded={isExpanded}
        onExpandedChange={setIsExpanded}
        label={fallback.expandLabel}
        expandedLabel={fallback.collapseLabel}
        variant="icon"
        size="xs"
        controls={contentId}
      />
      {isExpanded ? (
        <div id={contentId} className="w-full">
          <StepList
            steps={fallback.steps}
            secretKey={secretKey}
            onAfterStepCopy={onAfterStepCopy}
            onAfterStepDownload={onAfterStepDownload}
          />
        </div>
      ) : null}
    </div>
  );
}

/** Without a prefilled key, snippets and downloads carry the placeholder, so the step says to replace it. */
function describeStep(
  step: AgentSetupStep,
  secretKey: string | undefined,
): RichDescription {
  const hasPlaceholder =
    step.code?.includes(GATEWAY_KEY_PLACEHOLDER) === true ||
    step.download?.content.includes(GATEWAY_KEY_PLACEHOLDER) === true;
  const needsKeyHint = !secretKey && hasPlaceholder;
  const text = [step.description, needsKeyHint ? REPLACE_KEY_HINT : undefined]
    .filter(Boolean)
    .join(" ");
  if (!step.link) return text;
  return [
    ...(text ? [{ type: "text" as const, text: `${text} ` }] : []),
    { type: "link", text: step.link.label, href: step.link.href },
  ];
}
