import { useRef, useState } from "react";
import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import type { GatewayEnabledModels } from "@/src/features/ai-gateway/types/gatewayEnabledModels";
import { ModelPatternsInput } from "./ModelPatternsInput";

const SAMPLE_ENABLED_MODELS: GatewayEnabledModels = {
  connections: [
    { name: "oai", isCatalogUnknown: false },
    { name: "Anthropic", isCatalogUnknown: false },
    { name: "amazon-bedrock", isCatalogUnknown: false },
  ],
  models: [
    { slug: "oai:gpt-4o", model: "gpt-4o", provider: "OPENAI" },
    { slug: "oai:gpt-4o-mini", model: "gpt-4o-mini", provider: "OPENAI" },
    { slug: "oai:o3-pro", model: "o3-pro", provider: "OPENAI" },
    {
      slug: "Anthropic:claude-opus-4-6",
      model: "claude-opus-4-6",
      provider: "ANTHROPIC",
    },
    {
      slug: "Anthropic:claude-sonnet-4-6",
      model: "claude-sonnet-4-6",
      provider: "ANTHROPIC",
    },
    {
      slug: "Anthropic:claude-haiku-4-5-20251001",
      model: "claude-haiku-4-5-20251001",
      provider: "ANTHROPIC",
    },
    {
      slug: "amazon-bedrock:us.anthropic.claude-sonnet-4-6-v1:0",
      model: "us.anthropic.claude-sonnet-4-6-v1:0",
      provider: "BEDROCK",
    },
    {
      slug: "amazon-bedrock:anthropic.claude-3-7-sonnet-20250219-v1:0",
      model: "anthropic.claude-3-7-sonnet-20250219-v1:0",
      provider: "BEDROCK",
    },
  ],
};

function StoryModelPatternsInput({
  initialPatterns = [],
  emptyRepresentsAll = false,
  enabledModels = SAMPLE_ENABLED_MODELS,
  onBlur,
}: {
  initialPatterns?: string[];
  emptyRepresentsAll?: boolean;
  enabledModels?: GatewayEnabledModels;
  onBlur: () => void;
}) {
  const [patterns, setPatterns] = useState(initialPatterns);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="w-96">
      <ModelPatternsInput
        label="Models"
        describedById={undefined}
        name="allowedModels"
        patterns={patterns}
        enabledModels={enabledModels}
        emptyRepresentsAll={emptyRepresentsAll}
        onPatternsChange={setPatterns}
        onBlur={onBlur}
        inputRef={inputRef}
      />
    </div>
  );
}

const meta = preview.meta({
  component: StoryModelPatternsInput,
  args: {
    onBlur: fn(),
  },
});

export const EmptyPolicy = meta.story({
  args: {
    initialPatterns: [],
    emptyRepresentsAll: false,
  },
});

export const EmptyApiKey = meta.story({
  args: {
    initialPatterns: [],
    emptyRepresentsAll: true,
  },
});

export const WithSelectedPatterns = meta.story({
  args: {
    initialPatterns: ["*:claude-*", "oai:gpt-4o", "*:*sonnet*", "-*haiku*"],
    emptyRepresentsAll: false,
  },
});
