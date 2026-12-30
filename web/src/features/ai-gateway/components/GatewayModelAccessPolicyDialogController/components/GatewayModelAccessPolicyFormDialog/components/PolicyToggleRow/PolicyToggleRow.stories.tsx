import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { PolicyToggleRow } from "./PolicyToggleRow";

const meta = preview.meta({
  component: PolicyToggleRow,
});

export const Unchecked = meta.story({
  args: {
    label: "Only allow models with a price",
    description: "Require configured pricing to call a model.",
    checked: false,
    onCheckedChange: fn(),
  },
});

export const CheckedWithTooltip = meta.story({
  args: {
    label: "Only allow models with a price",
    description: "Require configured pricing to call a model.",
    tooltip:
      "Blocks models without an organization or Langfuse price. Providers that report billed cost directly (OpenRouter, Vercel, xAI) are always allowed.",
    checked: true,
    onCheckedChange: fn(),
  },
});
