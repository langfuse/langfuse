import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { EVERYONE_TARGET_VALUE } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";

/**
 * Enforces mutual exclusivity between Everyone (`ORGANIZATION`) and specific
 * groups, users, or API keys.
 */
export function toggleGatewayTargetOption(
  current: readonly AsyncAutocompleteOption[],
  option: AsyncAutocompleteOption,
): AsyncAutocompleteOption[] {
  const isSelected = current.some((item) => item.value === option.value);
  if (option.value === EVERYONE_TARGET_VALUE) {
    return isSelected
      ? []
      : [{ value: option.value, label: option.label, icon: option.icon }];
  }
  const withoutEveryone = current.filter(
    (item) => item.value !== EVERYONE_TARGET_VALUE,
  );
  if (isSelected) {
    return withoutEveryone.filter((item) => item.value !== option.value);
  }
  return [...withoutEveryone, option];
}
