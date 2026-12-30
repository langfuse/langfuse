import preview from "@/.storybook/preview";

import { CopyIconButton } from "./CopyIconButton";

const meta = preview.meta({
  component: CopyIconButton,
});

export const Default = meta.story({
  args: {
    value: "route:coding-v2",
  },
});

export const CustomTooltip = meta.story({
  args: {
    value: "openai:gpt-5",
    tooltipLabel: "Copy model ID",
  },
});
