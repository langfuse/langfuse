import { MultiSelectTagInput } from "@/src/components/design-system/fields/MultiSelectTagInput/MultiSelectTagInput";
import {
  GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS,
  GATEWAY_GUARDRAIL_TARGET_LABELS,
  GATEWAY_GUARDRAIL_TARGETS,
} from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import {
  normalizeGuardrailTargets,
  supportsEntireInputScope,
  type GatewayGuardrailTarget,
  type GatewayGuardrailUiAction,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";

export type GatewayGuardrailRunsOnFieldProps = {
  id?: string;
  ariaDescribedBy?: string;
  ariaInvalid?: boolean;
  value: readonly GatewayGuardrailTarget[];
  action: GatewayGuardrailUiAction;
  disabled?: boolean;
  onChange: (nextValue: GatewayGuardrailTarget[]) => void;
  onBlur?: () => void;
};

/**
 * Multi-select tag control for choosing which model and MCP tool-call surfaces
 * a guardrail evaluates. Selecting `LAST_TURN` disables `ENTIRE_INPUT` and vice
 * versa so only one model input scope can be active at a time.
 */
export function GatewayGuardrailRunsOnField({
  id,
  ariaDescribedBy,
  ariaInvalid = false,
  value,
  action,
  disabled = false,
  onChange,
  onBlur,
}: GatewayGuardrailRunsOnFieldProps) {
  const allowEntireInput = supportsEntireInputScope(action);
  const hasLastTurn = value.includes("LAST_TURN");
  const hasEntireInput = value.includes("ENTIRE_INPUT");

  const options = GATEWAY_GUARDRAIL_TARGETS.map((target) => {
    if (target === "LAST_TURN") {
      return {
        value: target,
        label: GATEWAY_GUARDRAIL_TARGET_LABELS[target],
        disabled: hasEntireInput,
        description: hasEntireInput
          ? "Remove Entire input to select Last turn."
          : GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS[target],
      };
    }
    if (target === "ENTIRE_INPUT") {
      const targetDisabled = !allowEntireInput || hasLastTurn;
      let description: string = GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS[target];
      if (!allowEntireInput) {
        description = "Only available when action is Redact, Log, or Enforce.";
      } else if (hasLastTurn) {
        description = "Remove Last turn to select Entire input.";
      }
      return {
        value: target,
        label: GATEWAY_GUARDRAIL_TARGET_LABELS[target],
        disabled: targetDisabled,
        description,
      };
    }
    return {
      value: target,
      label: GATEWAY_GUARDRAIL_TARGET_LABELS[target],
      description: GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS[target],
    };
  });

  return (
    <MultiSelectTagInput<GatewayGuardrailTarget>
      id={id}
      aria-label="Runs on"
      aria-describedby={ariaDescribedBy}
      aria-invalid={ariaInvalid}
      value={[...value]}
      options={options}
      onValueChange={(nextValue) => {
        onChange(normalizeGuardrailTargets(nextValue));
        onBlur?.();
      }}
      placeholder="Select targets"
      searchPlaceholder="Search options..."
      emptyMessage="No options found."
      disabled={disabled}
      error={ariaInvalid}
    />
  );
}
