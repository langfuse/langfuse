import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";

export type AIFeaturesDataUseSegment =
  | { type: "text"; content: string }
  | { type: "emphasis"; content: string }
  | { type: "link"; label: string; href: string };

const AI_FEATURES_DOCS_URL = "https://langfuse.com/security/ai-features";

/** True on Langfuse Cloud only: a self-hosted instance picks its own provider. */
export const AI_FEATURES_CLOUD_DATA_USE =
  "Data stays within your Langfuse AWS region. It is never used to train AI models and not shared with third parties.";

/**
 * What turning AI features on means for an organization's data, as content
 * segments the caller renders. `short` is the one-sentence form.
 */
export function useAIFeaturesDataUseText({
  short = false,
}: {
  short?: boolean;
} = {}): AIFeaturesDataUseSegment[] {
  const { isLangfuseCloud } = useLangfuseCloudRegion();

  if (short) {
    return isLangfuseCloud
      ? [
          {
            type: "text",
            content:
              "When enabled, relevant data can be sent to AWS Bedrock in your data region for processing. ",
          },
          {
            type: "link",
            label: "Learn more",
            href: AI_FEATURES_DOCS_URL,
          },
        ]
      : [
          {
            type: "text",
            content:
              "When enabled, relevant data can be sent to the model provider configured by your instance administrator for processing.",
          },
        ];
  }

  if (!isLangfuseCloud) {
    return [
      {
        type: "text",
        content:
          "This setting applies to all users and projects. When enabled, Halo can send relevant project data to the model provider configured by your instance administrator.",
      },
    ];
  }

  return [
    {
      type: "text",
      content: "This setting applies to all users and projects. Any data ",
    },
    { type: "emphasis", content: "can" },
    {
      type: "text",
      content:
        " be sent to AWS Bedrock within the Langfuse data region. Your data will not be used to train models. Applicable HIPAA, SOC2, GDPR, and ISO 27001 compliance remains intact. ",
    },
    {
      type: "link",
      label: "More details in the docs here.",
      href: AI_FEATURES_DOCS_URL,
    },
  ];
}
