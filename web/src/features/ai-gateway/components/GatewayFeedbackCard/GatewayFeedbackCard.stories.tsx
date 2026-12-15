import { fn } from "storybook/test";

import preview from "@/.storybook/preview";
import { GatewayFeedbackCard } from "./GatewayFeedbackCard";

const meta = preview.meta({
  component: GatewayFeedbackCard,
});

export const Default = meta.story({
  args: {
    mode: "feedback-form",
    onDismiss: fn(),
    onShareFeedback: fn(),
  },
});

export const BookCall = meta.story({
  args: {
    mode: "book-call",
    onDismiss: fn(),
    onBookCallClick: fn(),
  },
});
