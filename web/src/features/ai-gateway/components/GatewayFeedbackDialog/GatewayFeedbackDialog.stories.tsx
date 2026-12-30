import { fn } from "storybook/test";

import { withOpenOverlay } from "@/.storybook/decorators/withOpenOverlay";
import preview from "@/.storybook/preview";
import { GatewayFeedbackDialog } from "./GatewayFeedbackDialog";

const meta = preview.meta({
  decorators: [withOpenOverlay],
  component: GatewayFeedbackDialog,
  args: {
    isSubmitting: false,
    errorMessage: null,
    onBookCallClick: fn(),
    onSubmit: fn(),
  },
});

export const Default = meta.story({});

export const WithSelectionAndNote = meta.story({
  args: {
    initialValues: {
      topics: ["missing_provider", "budgets_cost_controls"],
      message: "We need Fireworks AI support and per-team monthly hard caps.",
    },
  },
});

export const Submitting = meta.story({
  args: {
    isSubmitting: true,
    initialValues: {
      topics: ["guardrails"],
      message: "Custom PII redaction webhook support would help.",
    },
  },
});

export const Error = meta.story({
  args: {
    errorMessage: "Feedback could not be sent. Please try again.",
    initialValues: {
      topics: ["something_broken"],
      message: "Streaming responses drop after 60 seconds.",
    },
  },
});
