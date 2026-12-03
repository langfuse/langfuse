import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import { GatewayDefaultModelAccessPolicyDialog } from "./GatewayDefaultModelAccessPolicyDialog";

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

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: GatewayDefaultModelAccessPolicyDialog,
});

export const AllEnabledModels = meta.story({
  args: {
    initialPatterns: ["*"],
    enabledModels: ENABLED_MODELS,
    isSubmitting: false,
    errorMessage: null,
    onSubmit: fn(),
  },
});

export const CustomPatterns = meta.story({
  args: {
    initialPatterns: ["*", "-openai-prod:o3*", "-anthropic-prod:claude-opus-*"],
    enabledModels: ENABLED_MODELS,
    isSubmitting: false,
    errorMessage: null,
    onSubmit: fn(),
  },
});

export const AllowListMode = meta.story({
  args: {
    initialPatterns: [],
    enabledModels: ENABLED_MODELS,
    isSubmitting: false,
    errorMessage: null,
    onSubmit: fn(),
  },
});
