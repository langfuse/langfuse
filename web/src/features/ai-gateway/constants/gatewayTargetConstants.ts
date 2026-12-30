import { Globe } from "@langfuse/icons";

import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";

export const EVERYONE_TARGET_VALUE = "org:everyone";
export const GROUP_TARGET_PREFIX = "group:";
export const USER_TARGET_PREFIX = "user:";
export const API_KEY_TARGET_PREFIX = "key:";
export const GATEWAY_TARGET_MAX_ASSIGNMENTS = 100;
export const GATEWAY_DEFAULT_EVERYONE_LABEL = "Everyone (default)";

export const EVERYONE_TARGET_OPTION: AsyncAutocompleteOption = {
  value: EVERYONE_TARGET_VALUE,
  label: "Everyone",
  icon: Globe,
};

export const GATEWAY_DEFAULT_EVERYONE_OPTION = {
  label: GATEWAY_DEFAULT_EVERYONE_LABEL,
} as const;

export const GATEWAY_DEFAULT_EVERYONE_TARGET: AsyncAutocompleteOption = {
  ...EVERYONE_TARGET_OPTION,
  label: GATEWAY_DEFAULT_EVERYONE_LABEL,
};
