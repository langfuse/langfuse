import { expect, fn, within } from "storybook/test";

import preview from "@/.storybook/preview";
import { createGatewayModelAccessStore } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/stores/createGatewayModelAccessStore";
import { GatewayConnectionModelsTable } from "./GatewayConnectionModelsTable";

const meta = preview.meta({ component: GatewayConnectionModelsTable });

function createModelAccess(allowedModels: string[] | null) {
  const modelAccessStore = createGatewayModelAccessStore(allowedModels);
  return {
    modelAccessStore,
    onToggleModel: fn((model: string, enabled: boolean) =>
      modelAccessStore.getState().actions.setOptimisticEnabled(model, enabled),
    ),
  };
}

const actions = {
  connectionName: "openai",
  provider: "OPENAI" as const,
  isSaving: false,
  customModels: [],
  onRemoveCustomModel: fn(),
  onSetModelsEnabled: fn(),
};

export const Default = meta.story({
  args: {
    ...actions,
    ...createModelAccess([
      "claude-sonnet-4-5",
      "ft:gpt-4o-mini:acme::abc123",
      "gpt-4o",
    ]),
    models: [
      "claude-haiku-4-5",
      "claude-sonnet-4-5",
      "ft:gpt-4o-mini:acme::abc123",
      "gpt-4o",
      "gpt-4o-mini",
    ],
    customModels: [{ id: "ft:gpt-4o-mini:acme::abc123" }],
  },
});

export const Empty = meta.story({
  args: {
    ...actions,
    ...createModelAccess(null),
    models: [],
  },
});

export const Saving = meta.story({
  args: {
    ...actions,
    ...createModelAccess(["gpt-4o"]),
    isSaving: true,
    models: ["gpt-4o", "gpt-4o-mini"],
  },
});

const vercelModels = {
  ...actions,
  connectionName: "vercel",
  provider: "VERCEL" as const,
  ...createModelAccess(null),
  models: ["anthropic/claude-sonnet-5", "openai/gpt-6-luna-decisions"],
  modelApiFormats: {
    "anthropic/claude-sonnet-5": [
      "openai.responses" as const,
      "openai.chat-completions" as const,
      "anthropic.messages" as const,
    ],
    "openai/gpt-6-luna-decisions": ["openai.decisions" as const],
  },
};

export const WithSeveralApiFormats = meta.story({
  name: "With several API formats",
  args: vercelModels,
});

const pricedModelsSample = {
  ...actions,
  ...createModelAccess(null),
  models: [
    "chat-latest",
    "codex-auto-review",
    "gpt-4.1",
    "gpt-4.1-mini",
    "gpt-4o",
    "gpt-5",
  ],
  modelPrices: {
    "gpt-4.1": {
      modelId: "m1",
      prices: {
        input: 0.000002,
        output: 0.000008,
        input_cache_read: 0.0000005,
        input_cache_creation: 0.000002,
      },
    },
    "gpt-4.1-mini": {
      modelId: "m2",
      prices: {
        input: 0.0000004,
        output: 0.0000016,
        input_cache_read: 0.0000001,
      },
    },
    "gpt-4o": {
      modelId: "m3",
      prices: {
        input: 0.0000025,
        output: 0.00001,
        input_cache_read: 0.00000125,
      },
    },
    "gpt-5": {
      modelId: "m4",
      prices: {
        input: 0.00000125,
        output: 0.00001,
        input_cache_read: 0.000000125,
        output_reasoning: 0.00001,
      },
    },
  },
  onPriceFilterChange: fn(),
  onSetModelPrice: fn(),
};

export const WithMissingPrices = meta.story({
  args: {
    ...pricedModelsSample,
    priceFilter: "all" as const,
  },
});

export const FilteredToMissingPrices = meta.story({
  args: {
    ...pricedModelsSample,
    priceFilter: "unpriced" as const,
  },
});

export const LoadingPrices = meta.story({
  args: {
    ...actions,
    ...createModelAccess(null),
    models: ["gpt-4.1", "gpt-4o"],
    modelPrices: "loading" as const,
  },
});

export const ProviderReportedPrices = meta.story({
  args: {
    ...actions,
    connectionName: "openrouter",
    provider: "OPENROUTER" as const,
    ...createModelAccess(null),
    models: ["anthropic/claude-sonnet-4-5", "openai/gpt-5", "x-ai/grok-4"],
    modelPrices: "provider-reported" as const,
  },
});

export const TogglesWhileSaving = meta.story({
  name: "(Test) Toggles while saving",
  args: {
    ...actions,
    ...createModelAccess(["gpt-4o"]),
    isSaving: true,
    models: ["gpt-4o", "gpt-4o-mini"],
  },
  play: async ({ args, canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const toggle = canvas.getByRole("switch", { name: "Enable gpt-4o-mini" });

    await expect(toggle).toBeEnabled();
    await userEvent.click(toggle);

    await expect(args.onToggleModel).toHaveBeenCalledWith("gpt-4o-mini", true);
    await expect(
      canvas.getByRole("switch", { name: "Disable gpt-4o-mini" }),
    ).toBeChecked();
  },
});

export const FiltersByApiFormats = meta.story({
  name: "(Test) Filters by several API formats",
  args: vercelModels,
  play: async ({ canvasElement, userEvent }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    await userEvent.click(
      canvas.getByRole("combobox", { name: "Filter by api formats" }),
    );
    await userEvent.click(
      body.getByRole("option", { name: "OpenAI Decisions" }),
    );

    await expect(canvas.getByText("openai/gpt-6-luna-decisions")).toBeVisible();
    await expect(
      canvas.queryByText("anthropic/claude-sonnet-5"),
    ).not.toBeInTheDocument();

    await userEvent.click(
      body.getByRole("option", { name: "Anthropic Messages" }),
    );

    await expect(
      canvas.getByRole("combobox", { name: "Filter by api formats" }),
    ).toHaveTextContent("OpenAI Decisions, Anthropic Messages");
    await expect(canvas.getByText("anthropic/claude-sonnet-5")).toBeVisible();
    await expect(canvas.getByText("openai/gpt-6-luna-decisions")).toBeVisible();
  },
});
