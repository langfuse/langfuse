import {
  InvalidRequestError,
  LangfuseNotFoundError,
  type Plan,
} from "@langfuse/shared";

import { env } from "@/src/env.mjs";
import {
  GATEWAY_FEEDBACK_TOPIC_LABELS,
  type GatewayFeedbackTopicId,
} from "@/src/features/ai-gateway/constants/gatewayFeedback";
import { submitFeedback } from "@/src/features/feedback/server/FeedbackService";
import type { AuthedSession } from "@/src/server/api/trpc";

const DEFAULT_GATEWAY_FEEDBACK_TARGET = "ai-gateway";

export class GatewayFeedbackService {
  /** Routes to a gateway-specific Slack webhook when set, otherwise falls back to shared product feedback intake. */
  private resolveWebhookUrl() {
    return (
      env.LANGFUSE_AI_GATEWAY_FEEDBACK_SLACK_WEBHOOK ??
      env.LANGFUSE_FEEDBACK_INTAKE_SLACK_WEBHOOK
    );
  }

  async submit(params: {
    organizationId: string;
    session: AuthedSession;
    topics: readonly GatewayFeedbackTopicId[];
    message?: string;
    pageSlug?: string;
  }) {
    if (!env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION) {
      throw new LangfuseNotFoundError();
    }

    const uniqueTopics = [...new Set(params.topics)];
    const trimmedMessage = params.message?.trim() ?? "";

    if (uniqueTopics.length === 0 && trimmedMessage.length === 0) {
      throw new InvalidRequestError(
        "Select at least one topic or write a note before sending feedback.",
      );
    }

    const organization = params.session.user.organizations.find(
      (org) => org.id === params.organizationId,
    );
    const plan: Plan =
      organization?.plan ??
      (env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION ? "cloud:hobby" : "oss");

    const sections: string[] = [];
    if (uniqueTopics.length > 0) {
      const labels = uniqueTopics.map(
        (topic) => GATEWAY_FEEDBACK_TOPIC_LABELS[topic],
      );
      sections.push(`Missing: ${labels.join(", ")}`);
    }
    if (trimmedMessage.length > 0) {
      sections.push(trimmedMessage);
    }

    const trimmedSlug = params.pageSlug?.trim();
    const target = trimmedSlug
      ? `${DEFAULT_GATEWAY_FEEDBACK_TARGET}/${trimmedSlug}`
      : DEFAULT_GATEWAY_FEEDBACK_TARGET;

    return submitFeedback({
      input: {
        targetType: "ai-gateway",
        target,
        feedback: sections.join("\n\n"),
      },
      source: "web-ai-gateway",
      scope: {
        orgId: params.organizationId,
        plan,
        rateLimitOverrides: organization?.cloudConfig?.rateLimitOverrides ?? [],
      },
      rateLimitResource: "ai-gateway-feedback",
      webhookUrl: this.resolveWebhookUrl(),
      userEmail: params.session.user.email ?? undefined,
    });
  }
}
