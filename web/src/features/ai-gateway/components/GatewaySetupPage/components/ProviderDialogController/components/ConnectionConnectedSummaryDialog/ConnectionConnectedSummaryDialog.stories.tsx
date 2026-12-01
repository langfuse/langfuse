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
    connectionName: "openai",
    enabledModelCount: 18,
    unpricedModels: [
      "chat-latest",
      "chatgpt-image-latest",
      "codex-auto-review",
      "gpt-4o-mini-transcribe-2025-12-15",
      "gpt-4o-mini-tts-2025-12-15",
      "gpt-realtime-preview-1",
      "gpt-realtime-preview-2",
      "gpt-audio-preview-1",
      "gpt-audio-preview-2",
      "sora-2-pro",
      "sora-2",
      "ft:gpt-4o-mini:acme::abc123",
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
