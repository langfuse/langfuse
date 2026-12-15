export const GATEWAY_FEEDBACK_DISMISS_ID = "ai-gateway-sidebar-feedback:v1";

export const GATEWAY_FEEDBACK_AVATAR_PATH =
  "/assets/ai-gateway-feedback-avatar.webp";

export const GATEWAY_FEEDBACK_BOOKING_URL =
  "https://cal.com/team/langfuse/langfuse-ai-gateway";

export const GATEWAY_FEEDBACK_MAX_MESSAGE_LENGTH = 2_500;

export const GATEWAY_FEEDBACK_TOPICS = [
  { id: "missing_provider", label: "Missing a provider" },
  { id: "authentication_options", label: "Authentication options" },
  { id: "setup_confusing", label: "Setup was confusing" },
  { id: "budgets_cost_controls", label: "Budgets & cost controls" },
  { id: "guardrails", label: "Guardrails" },
  { id: "something_broken", label: "Something is broken" },
] as const;

export type GatewayFeedbackTopicId =
  (typeof GATEWAY_FEEDBACK_TOPICS)[number]["id"];

export const GATEWAY_FEEDBACK_TOPIC_IDS = [
  "missing_provider",
  "authentication_options",
  "setup_confusing",
  "budgets_cost_controls",
  "guardrails",
  "something_broken",
] as const satisfies readonly [
  GatewayFeedbackTopicId,
  ...GatewayFeedbackTopicId[],
];

export const GATEWAY_FEEDBACK_TOPIC_LABELS: Record<
  GatewayFeedbackTopicId,
  string
> = {
  missing_provider: "Missing a provider",
  authentication_options: "Authentication options",
  setup_confusing: "Setup was confusing",
  budgets_cost_controls: "Budgets & cost controls",
  guardrails: "Guardrails",
  something_broken: "Something is broken",
};
