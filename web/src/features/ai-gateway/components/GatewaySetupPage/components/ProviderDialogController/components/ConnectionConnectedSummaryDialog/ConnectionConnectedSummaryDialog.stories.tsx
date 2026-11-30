import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { ConnectionConnectedSummaryDialog } from "./ConnectionConnectedSummaryDialog";

const meta = preview.meta({
  component: ConnectionConnectedSummaryDialog,
  decorators: [withOpenOverlay],
});

export const ManyUnpricedModels = meta.story({
  args: {
    connectionName: "xai",
    enabledModelCount: 18,
    unpricedModels: [
      "grok-code-fast-1",
      "grok-4-0709",
      "grok-2-image-1212",
      "grok-2-vision-1212",
      "grok-3-fast",
      "grok-3-mini-fast",
      "grok-4-fast-reasoning",
      "grok-4-fast-non-reasoning",
      "grok-imagine-v1",
      "grok-beta",
      "grok-vision-beta",
      "grok-4-heavy",
    ],
    onSetPrices: fn(),
  },
});

export const FewUnpricedModels = meta.story({
  args: {
    connectionName: "openai",
    enabledModelCount: 18,
    unpricedModels: [
      "chat-latest",
      "chatgpt-image-latest",
      "codex-auto-review",
    ],
    onSetPrices: fn(),
  },
});

export const SingleUnpricedModel = meta.story({
  args: {
    connectionName: "anthropic",
    enabledModelCount: 6,
    unpricedModels: ["claude-experimental-1"],
    onSetPrices: fn(),
  },
});
