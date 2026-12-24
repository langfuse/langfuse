import { useState } from "react";
import { KeyRound, User, Users } from "@langfuse/icons";
import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import type { AsyncAutocompleteOption } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import {
  GatewayModelAccessPolicyFormDialog,
  type GatewayModelAccessPolicyFormDialogProps,
} from "./GatewayModelAccessPolicyFormDialog";

const ENABLED_MODELS: GatewayEnabledModels = {
  connections: [
    { name: "openai-prod", isCatalogUnknown: false },
    { name: "anthropic-prod", isCatalogUnknown: false },
  ],
  models: [
    {
      slug: "openai-prod:gpt-4o-mini",
      model: "gpt-4o-mini",
      provider: "OPENAI",
    },
    {
      slug: "openai-prod:o3-pro",
      model: "o3-pro",
      provider: "OPENAI",
    },
    {
      slug: "anthropic-prod:claude-opus-4-6",
      model: "claude-opus-4-6",
      provider: "ANTHROPIC",
    },
  ],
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

function StoryPolicyFormDialog(
  props: Omit<
    GatewayModelAccessPolicyFormDialogProps,
    "enabledModels" | "targetPicker" | "onSubmit"
  > & { supportsGroups?: boolean },
) {
  const { supportsGroups = true, ...dialogProps } = props;
  const [search, setSearch] = useState("");
  const available = supportsGroups
    ? TARGET_OPTIONS
    : TARGET_OPTIONS.filter((opt) => !opt.value.startsWith("group:"));

  return (
    <GatewayModelAccessPolicyFormDialog
      {...dialogProps}
      enabledModels={ENABLED_MODELS}
      pricedModels={new Set(["gpt-4o-mini", "claude-opus-4-6"])}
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
  component: StoryPolicyFormDialog,
});

export const CreatePolicy = meta.story({
  args: {
    mode: "create",
    initialValues: {
      name: "Frontier models",
      allowedModels: ["openai-prod:o3*", "anthropic-prod:claude-opus-*"],
      onlyPricedModels: true,
      allowFastMode: true,
      maxReasoningLevel: null,
      targets: [TARGET_OPTIONS[0]!],
    },
    isSubmitting: false,
    errorMessage: null,
  },
});

export const CreateWithoutGroupsEntitlement = meta.story({
  args: {
    mode: "create",
    initialValues: {
      name: "",
      allowedModels: [],
      onlyPricedModels: false,
      allowFastMode: true,
      maxReasoningLevel: null,
      targets: [],
    },
    supportsGroups: false,
    isSubmitting: false,
    errorMessage: null,
  },
});

export const WithRequestOptionLimits = meta.story({
  args: {
    mode: "create",
    initialValues: {
      name: "Standard models",
      allowedModels: ["*"],
      onlyPricedModels: true,
      allowFastMode: false,
      maxReasoningLevel: "medium",
      targets: [TARGET_OPTIONS[0]!],
    },
    isSubmitting: false,
    errorMessage: null,
  },
});

export const EditPolicy = meta.story({
  args: {
    mode: "edit",
    initialValues: {
      name: "Frontier models",
      allowedModels: ["openai-prod:o3*", "anthropic-prod:claude-opus-*"],
      onlyPricedModels: false,
      allowFastMode: true,
      maxReasoningLevel: "high",
      targets: [TARGET_OPTIONS[0]!, TARGET_OPTIONS[1]!],
    },
    isSubmitting: false,
    errorMessage: null,
  },
});
