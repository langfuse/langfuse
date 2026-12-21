import { useId } from "react";

import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { RadioGroup } from "@/src/components/design-system/RadioGroup/RadioGroup";
import {
  GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS,
  GATEWAY_GUARDRAIL_TARGET_LABELS,
} from "@/src/features/ai-gateway/constants/gatewayGuardrails";
import {
  normalizeGuardrailTargets,
  supportsEntireInputScope,
  type GatewayGuardrailTarget,
  type GatewayGuardrailUiAction,
} from "@/src/features/ai-gateway/types/gatewayGuardrail";
import { cn } from "@/src/utils/tailwind";

type InputScopeChoice = "LAST_TURN" | "ENTIRE_INPUT";

const INDEPENDENT_TARGETS: readonly Exclude<
  GatewayGuardrailTarget,
  InputScopeChoice
>[] = ["OUTPUT", "TOOL_CALL_ARGUMENTS", "TOOL_CALL_RESULTS"];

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
 * Multi-select checkbox control for choosing which model and MCP tool-call
 * surfaces a guardrail evaluates. Model input (`LAST_TURN` vs `ENTIRE_INPUT`)
 * is mutually exclusive and shown as a radio sub-choice when Input is enabled.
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
  const baseId = useId();
  const allowEntireInput = supportsEntireInputScope(action);
  const selectedInputScope = getSelectedInputScope(value);
  const isInputChecked = selectedInputScope !== null;

  const handleToggleInput = (nextChecked: boolean | "indeterminate") => {
    const withoutInput = value.filter(
      (target) => target !== "LAST_TURN" && target !== "ENTIRE_INPUT",
    );
    const nextValue =
      nextChecked === true
        ? normalizeGuardrailTargets(["LAST_TURN", ...withoutInput])
        : normalizeGuardrailTargets(withoutInput);
    onChange(nextValue);
    onBlur?.();
  };

  const handleInputScopeChange = (nextScope: string) => {
    if (nextScope !== "LAST_TURN" && nextScope !== "ENTIRE_INPUT") return;
    if (nextScope === "ENTIRE_INPUT" && !allowEntireInput) return;
    const withoutInput = value.filter(
      (target) => target !== "LAST_TURN" && target !== "ENTIRE_INPUT",
    );
    onChange(normalizeGuardrailTargets([nextScope, ...withoutInput]));
    onBlur?.();
  };

  const handleToggleTarget = (
    target: Exclude<GatewayGuardrailTarget, InputScopeChoice>,
    nextChecked: boolean | "indeterminate",
  ) => {
    const nextValue =
      nextChecked === true
        ? normalizeGuardrailTargets([...value, target])
        : normalizeGuardrailTargets(value.filter((item) => item !== target));
    onChange(nextValue);
    onBlur?.();
  };

  const inputCheckboxId = `${baseId}-input`;
  const lastTurnRadioId = `${baseId}-last-turn`;
  const entireInputRadioId = `${baseId}-entire-input`;

  return (
    <div
      id={id}
      role="group"
      aria-label="Runs on"
      aria-describedby={ariaDescribedBy}
      className={cn(
        "border-border divide-border divide-y rounded-md border",
        ariaInvalid && "border-destructive",
      )}
    >
      <div className="p-3">
        <label
          htmlFor={inputCheckboxId}
          className={cn(
            "flex items-start gap-2.5",
            disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
          )}
        >
          <span className="pt-0.5">
            <Checkbox
              id={inputCheckboxId}
              checked={isInputChecked}
              disabled={disabled}
              onCheckedChange={handleToggleInput}
            />
          </span>
          <span className="flex flex-col gap-0.5">
            <span className="text-foreground text-sm leading-tight">Input</span>
            <span className="text-muted-foreground text-xs">
              Model prompts before sending to the provider.
            </span>
          </span>
        </label>

        {isInputChecked ? (
          <div className="pt-2.5 pl-6.5">
            <RadioGroup
              aria-label="Input scope"
              value={selectedInputScope}
              onValueChange={handleInputScopeChange}
            >
              <label
                htmlFor={lastTurnRadioId}
                className={cn(
                  "flex items-start gap-2 text-sm",
                  disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                )}
              >
                <span className="pt-0.5">
                  <RadioGroup.Item
                    id={lastTurnRadioId}
                    value="LAST_TURN"
                    disabled={disabled}
                  />
                </span>
                <span className="flex flex-col">
                  <span className="text-foreground text-xs">
                    {GATEWAY_GUARDRAIL_TARGET_LABELS.LAST_TURN}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS.LAST_TURN}
                  </span>
                </span>
              </label>

              <label
                htmlFor={entireInputRadioId}
                className={cn(
                  "flex items-start gap-2 text-sm",
                  disabled || !allowEntireInput
                    ? "cursor-not-allowed opacity-60"
                    : "cursor-pointer",
                )}
              >
                <span className="pt-0.5">
                  <RadioGroup.Item
                    id={entireInputRadioId}
                    value="ENTIRE_INPUT"
                    disabled={disabled || !allowEntireInput}
                  />
                </span>
                <span className="flex flex-col">
                  <span className="text-foreground text-xs">
                    {GATEWAY_GUARDRAIL_TARGET_LABELS.ENTIRE_INPUT}
                  </span>
                  <span className="text-muted-foreground text-xs">
                    {allowEntireInput
                      ? GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS.ENTIRE_INPUT
                      : "Only available when action is Redact, Log, or Enforce."}
                  </span>
                </span>
              </label>
            </RadioGroup>
          </div>
        ) : null}
      </div>

      {INDEPENDENT_TARGETS.map((target) => {
        const targetId = `${baseId}-${target.toLowerCase()}`;
        return (
          <div key={target} className="p-3">
            <label
              htmlFor={targetId}
              className={cn(
                "flex items-start gap-2.5",
                disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
              )}
            >
              <span className="pt-0.5">
                <Checkbox
                  id={targetId}
                  checked={value.includes(target)}
                  disabled={disabled}
                  onCheckedChange={(checked) =>
                    handleToggleTarget(target, checked)
                  }
                />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-foreground text-sm leading-tight">
                  {GATEWAY_GUARDRAIL_TARGET_LABELS[target]}
                </span>
                <span className="text-muted-foreground text-xs">
                  {GATEWAY_GUARDRAIL_TARGET_DESCRIPTIONS[target]}
                </span>
              </span>
            </label>
          </div>
        );
      })}
    </div>
  );
}

function getSelectedInputScope(
  value: readonly GatewayGuardrailTarget[],
): InputScopeChoice | null {
  if (value.includes("ENTIRE_INPUT")) return "ENTIRE_INPUT";
  if (value.includes("LAST_TURN")) return "LAST_TURN";
  return null;
}
