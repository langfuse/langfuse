import { useMemo } from "react";

import {
  AsyncAutocompleteInput,
  type AsyncAutocompleteOption,
} from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { EVERYONE_TARGET_OPTION } from "@/src/features/ai-gateway/constants/guardrailTargetConstants";
import { toggleGuardrailTargetOption } from "@/src/features/ai-gateway/components/GatewayGuardrailTargetsInput/fns/toggleGuardrailTargetOption";

export type GatewayGuardrailTargetPicker = {
  options: AsyncAutocompleteOption[];
  search: string;
  onSearchChange: (value: string) => void;
  isLoading: boolean;
  supportsGroups?: boolean;
};

export type GatewayEveryoneOptionOverride = {
  label?: string;
  disabled?: boolean;
  secondaryLabel?: string;
};

export type GatewayGuardrailTargetsInputProps = {
  id?: string;
  describedById?: string;
  value: AsyncAutocompleteOption[];
  onChange: (value: AsyncAutocompleteOption[]) => void;
  picker: GatewayGuardrailTargetPicker;
  everyoneOption?: GatewayEveryoneOptionOverride;
  error?: boolean;
  disabled?: boolean;
};

/**
 * Target selector for gateway guardrails and model access policies: Everyone
 * (`ORGANIZATION`), or specific groups, users, and gateway API keys. Selecting
 * Everyone clears individual targets and vice versa.
 */
export function GatewayGuardrailTargetsInput({
  id,
  describedById,
  value,
  onChange,
  picker,
  everyoneOption,
  error,
  disabled,
}: GatewayGuardrailTargetsInputProps) {
  const resolvedEveryoneOption = useMemo<AsyncAutocompleteOption>(
    () => ({
      ...EVERYONE_TARGET_OPTION,
      ...(everyoneOption?.label ? { label: everyoneOption.label } : {}),
      ...(everyoneOption?.disabled ? { disabled: true } : {}),
      ...(everyoneOption?.secondaryLabel
        ? { secondaryLabel: everyoneOption.secondaryLabel }
        : {}),
    }),
    [
      everyoneOption?.disabled,
      everyoneOption?.label,
      everyoneOption?.secondaryLabel,
    ],
  );

  const options = useMemo(() => {
    const trimmed = picker.search.trim().toLowerCase();
    const includeEveryone =
      trimmed.length === 0 ||
      "everyone".includes(trimmed) ||
      resolvedEveryoneOption.label.toLowerCase().includes(trimmed);
    return includeEveryone
      ? [resolvedEveryoneOption, ...picker.options]
      : picker.options;
  }, [picker.options, picker.search, resolvedEveryoneOption]);

  const handleOptionSelect = (option: AsyncAutocompleteOption) => {
    picker.onSearchChange("");
    onChange(toggleGuardrailTargetOption(value, option));
  };

  const supportsGroups = picker.supportsGroups ?? true;
  const everyoneLabel = resolvedEveryoneOption.label;
  const emptyPlaceholder = supportsGroups
    ? `Select ${everyoneLabel}, groups, users, or API keys`
    : `Select ${everyoneLabel}, users, or API keys`;
  const addPlaceholder = supportsGroups
    ? "Add groups, users, or API keys"
    : "Add users or API keys";
  const emptyMessage = supportsGroups
    ? "No matching groups, users, or gateway keys."
    : "No matching users or gateway keys.";

  return (
    <AsyncAutocompleteInput
      id={id}
      aria-label="Applies to"
      aria-describedby={describedById}
      value={value}
      options={options}
      onValueChange={onChange}
      onOptionSelect={handleOptionSelect}
      search={{
        value: picker.search,
        onValueChange: picker.onSearchChange,
      }}
      loading={picker.isLoading ? { message: "Loading…" } : undefined}
      placeholder={value.length === 0 ? emptyPlaceholder : addPlaceholder}
      emptyMessage={emptyMessage}
      clearLabel="Clear targets"
      error={error}
      disabled={disabled}
    />
  );
}
