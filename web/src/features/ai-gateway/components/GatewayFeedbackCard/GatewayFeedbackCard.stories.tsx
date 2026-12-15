import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayFeedbackCard } from "./GatewayFeedbackCard";

const meta = preview.meta({
  component: GatewayFeedbackCard,
  args: {
    onDismiss: fn(),
    onShareFeedback: fn(),
  },
});

export const Default = meta.story({});
