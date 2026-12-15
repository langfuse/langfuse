import { useState } from "react";
import { KeyRound, User, Users } from "@langfuse/icons";
import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import { GATEWAY_RATE_LIMIT_EVERYONE_LABEL } from "@/src/features/ai-gateway/constants/gatewayRateLimits";
import { EVERYONE_TARGET_OPTION } from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import {
  GatewayRateLimitFormDialog,
  type GatewayRateLimitFormDialogProps,
} from "./GatewayRateLimitFormDialog";

const ENABLED_MODELS: GatewayEnabledModels = {
  connections: [
    { name: "openai", isCatalogUnknown: false },
    { name: "anthropic", isCatalogUnknown: false },
  ],
  models: [
    {
      slug: "openai:gpt-4o-mini",
      model: "gpt-4o-mini",
      provider: "OPENAI",
    },
    {
      slug: "openai:gpt-5",
      model: "gpt-5",
      provider: "OPENAI",
    },
    {
      slug: "anthropic:claude-opus-4-6",
      model: "claude-opus-4-6",
      provider: "ANTHROPIC",
    },
  ],
};

const EVERYONE_DEFAULT_OPTION: AsyncAutocompleteOption = {
  ...EVERYONE_TARGET_OPTION,
  label: GATEWAY_RATE_LIMIT_EVERYONE_LABEL,
};

const TARGET_OPTIONS: AsyncAutocompleteOption[] = [
  {
    value: "group:1",
    label: "Engineering",
    secondaryLabel: "12 members",
    icon: Users,
  },
  {
    value: "user:1",
    label: "Bob",
    secondaryLabel: "bob@example.com",
    icon: User,
  },
  {
    value: "key:1",
    label: "prod-eval-key",
    secondaryLabel: "API key",
    icon: KeyRound,
  },
];

function StoryRateLimitFormDialog(
  props: Omit<
    GatewayRateLimitFormDialogProps,
    "enabledModels" | "targetPicker" | "onSubmit"
  > & { supportsGroups?: boolean },
) {
  const { supportsGroups = true, ...dialogProps } = props;
  const [search, setSearch] = useState("");
  const available = supportsGroups
    ? TARGET_OPTIONS
    : TARGET_OPTIONS.filter((opt) => !opt.value.startsWith("group:"));

  return (
    <GatewayRateLimitFormDialog
      {...dialogProps}
      enabledModels={ENABLED_MODELS}
      targetPicker={{
        options: available,
        search,
        onSearchChange: setSearch,
        isLoading: false,
        supportsGroups,
      }}
      onSubmit={fn()}
    />
  );
}

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: StoryRateLimitFormDialog,
});

export const Default = meta.story({
  args: {
    mode: "create",
    initialValues: {
      name: "Default per key",
      requestsPerMinute: 120,
      modelPatterns: [],
      callerScope: "per_api_key",
      modelScope: "per_model",
      targets: [EVERYONE_DEFAULT_OPTION],
    },
    isSubmitting: false,
    errorMessage: null,
  },
});

export const SharedTeamPool = meta.story({
  args: {
    mode: "edit",
    initialValues: {
      name: "Opus burst cap",
      requestsPerMinute: 30,
      modelPatterns: ["anthropic:*opus*"],
      callerScope: "per_group",
      modelScope: "shared",
      targets: [TARGET_OPTIONS[0]!],
    },
    isSubmitting: false,
    errorMessage: null,
  },
});

export const WithoutGroupsEntitlement = meta.story({
  args: {
    mode: "create",
    initialValues: {
      name: "Org safety net",
      requestsPerMinute: 5000,
      modelPatterns: [],
      callerScope: "shared",
      modelScope: "per_connection",
      targets: [EVERYONE_DEFAULT_OPTION],
    },
    supportsGroups: false,
    isSubmitting: false,
    errorMessage: null,
  },
});

export const SaveError = meta.story({
  args: {
    mode: "create",
    initialValues: {
      name: "Default per key",
      requestsPerMinute: 120,
      modelPatterns: [],
      callerScope: "per_api_key",
      modelScope: "per_model",
      targets: [EVERYONE_DEFAULT_OPTION],
    },
    isSubmitting: false,
    errorMessage: "A rate limit with this name already exists",
  },
});
