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

export type GatewayGuardrailTargetsInputProps = {
  id?: string;
  describedById?: string;
  value: AsyncAutocompleteOption[];
  onChange: (value: AsyncAutocompleteOption[]) => void;
  picker: GatewayGuardrailTargetPicker;
  /** When false, omits the "Everyone" (`ORGANIZATION`) option. Defaults to true. */
  allowEveryone?: boolean;
  error?: boolean;
  disabled?: boolean;
};

/**
 * Target selector for gateway guardrails and model access policies: Everyone
 * (`ORGANIZATION`, when `allowEveryone` is true), or specific groups, users,
 * and gateway API keys. Selecting Everyone clears individual targets and vice
 * versa.
 */
export function GatewayGuardrailTargetsInput({
  id,
  describedById,
  value,
  onChange,
  picker,
  allowEveryone = true,
  error,
  disabled,
}: GatewayGuardrailTargetsInputProps) {
  const options = useMemo(() => {
    if (!allowEveryone) return picker.options;
    const trimmed = picker.search.trim().toLowerCase();
    const includeEveryone =
      trimmed.length === 0 || "everyone".includes(trimmed);
    return includeEveryone
      ? [EVERYONE_TARGET_OPTION, ...picker.options]
      : picker.options;
  }, [allowEveryone, picker.options, picker.search]);

  const handleOptionSelect = (option: AsyncAutocompleteOption) => {
    picker.onSearchChange("");
    onChange(toggleGuardrailTargetOption(value, option));
  };

  const supportsGroups = picker.supportsGroups ?? true;
  const emptyPlaceholder = getEmptyTargetsPlaceholder(
    allowEveryone,
    supportsGroups,
  );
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

function getEmptyTargetsPlaceholder(
  allowEveryone: boolean,
  supportsGroups: boolean,
) {
  if (allowEveryone) {
    return supportsGroups
      ? "Select Everyone, groups, users, or API keys"
      : "Select Everyone, users, or API keys";
  }
  return supportsGroups
    ? "Select groups, users, or API keys"
    : "Select users or API keys";
}
