import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { ConnectionConnectedSummary } from "./ConnectionConnectedSummary";

const meta = preview.meta({ component: ConnectionConnectedSummary });

export const ManyUnpricedModels = meta.story({
  args: {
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
    enabledModelCount: 6,
    unpricedModels: ["claude-experimental-1"],
    onSetPrices: fn(),
  },
});
