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

const EXCLUSIVE_WITH: Partial<
  Record<GatewayGuardrailTarget, GatewayGuardrailTarget>
> = {
  LAST_TURN: "ENTIRE_INPUT",
  ENTIRE_INPUT: "LAST_TURN",
};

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
  const availableTargets = supportsEntireInputScope(action)
    ? GATEWAY_GUARDRAIL_TARGETS
    : GATEWAY_GUARDRAIL_TARGETS.filter((target) => target !== "ENTIRE_INPUT");

  const options = availableTargets.map((target) => {
    const label = GATEWAY_GUARDRAIL_TARGET_LABELS[target];
    const exclusiveWith = EXCLUSIVE_WITH[target];
    const blockedBy =
      exclusiveWith && value.includes(exclusiveWith) ? exclusiveWith : null;
    return {
      value: target,
      label,
      disabled: blockedBy !== null,
      description: blockedBy
        ? `Remove ${GATEWAY_GUARDRAIL_TARGET_LABELS[blockedBy]} to select ${label}.`
        : GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS[target],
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
