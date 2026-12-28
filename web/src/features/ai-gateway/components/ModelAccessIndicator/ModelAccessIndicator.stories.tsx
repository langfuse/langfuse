import preview from "@/.storybook/preview";
import { ModelAccessIndicator } from "./ModelAccessIndicator";

const meta = preview.meta({
  component: ModelAccessIndicator,
});

export const Available = meta.story({
  args: {
    available: true,
    modelId: "gpt-4o-mini",
  },
});

export const Unavailable = meta.story({
  args: {
    available: false,
    modelId: "o3-pro",
  },
});
