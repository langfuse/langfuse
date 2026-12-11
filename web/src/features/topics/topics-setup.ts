import { topicsSetupSchema, type TopicsSetup } from "@langfuse/shared/topics";
import type { ConfigureTopicsSaveDraft } from "./ConfigureTopicsDialog";

type Slots = Pick<
  TopicsSetup,
  "summary" | "embedding" | "embeddingDimensions" | "clustering"
>;

/** The Topics Settings save: models and idle time; it never changes a rule. */
export function topicsSetupPayload(
  value: ConfigureTopicsSaveDraft,
  slots: Slots,
): TopicsSetup {
  const parsed = topicsSetupSchema.safeParse({
    ...slots,
    traceIdleMs: Number(value.idleSeconds) * 1000,
    processing: {
      llmTimeoutMs: value.llmTimeoutSeconds
        ? Number(value.llmTimeoutSeconds) * 1000
        : null,
      maxOutputTokens: value.maxOutputTokens
        ? Number(value.maxOutputTokens)
        : undefined,
      maxRetries: value.maxRetries ? Number(value.maxRetries) : null,
      maxConcurrentLlmCalls: value.maxConcurrentLlmCalls
        ? Number(value.maxConcurrentLlmCalls)
        : null,
    },
  });
  if (!parsed.success)
    throw new Error(
      parsed.error.issues[0]?.message ?? "Could not save Topics.",
    );
  return parsed.data;
}
