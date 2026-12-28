import { GATEWAY_KEY_PLACEHOLDER } from "@/src/features/ai-gateway/constants/agentSetupInstructions";
import type {
  AgentSetupInstructions,
  AgentSetupStep,
} from "@/src/features/ai-gateway/types/agentSetupInstructions";

/** Markdown for "Copy for agent"; it carries the key placeholder, never the key. */
export function formatAgentSetupMarkdown(instructions: AgentSetupInstructions) {
  const steps = instructions.steps.map((step, index) =>
    formatStep(step, index, "##"),
  );
  const fallbackSection = instructions.fallback
    ? [
        `## ${instructions.fallback.expandLabel}`,
        ...instructions.fallback.steps.map((step, index) =>
          formatStep(step, index, "###"),
        ),
      ]
    : [];

  const allSteps = [
    ...instructions.steps,
    ...(instructions.fallback?.steps ?? []),
  ];
  const hasKeyPlaceholder = allSteps.some(
    (step) =>
      step.code?.includes(GATEWAY_KEY_PLACEHOLDER) ||
      step.download?.content.includes(GATEWAY_KEY_PLACEHOLDER),
  );
  const keyGuidance = hasKeyPlaceholder
    ? `Ask the user for their Langfuse gateway key and use it in place of \`${GATEWAY_KEY_PLACEHOLDER}\`. Never write the key into a repository or a shared file.`
    : "Never write the user's Langfuse gateway key into a repository or a shared file.";

  return [
    `# ${instructions.heading}`,
    `${instructions.summary} ${keyGuidance}`,
    instructions.warning ? `> Note: ${instructions.warning}` : undefined,
    ...steps,
    ...fallbackSection,
    `Docs: ${instructions.docsUrl}`,
  ]
    .filter(Boolean)
    .join("\n\n")
    .concat("\n");
}

function formatStep(
  step: AgentSetupStep,
  index: number,
  headingPrefix: "##" | "###",
) {
  return [
    `${headingPrefix} ${index + 1}. ${step.title}`,
    step.description,
    step.link ? `[${step.link.label}](${step.link.href})` : undefined,
    step.download
      ? [
          `Save as \`${step.download.filename}\`:\n\n\`\`\`${downloadCodeFenceLanguage(step.download.mimeType)}\n${step.download.content.trimEnd()}\n\`\`\``,
          step.download.placeholderWarning
            ? `> Note: ${step.download.placeholderWarning}`
            : undefined,
        ]
          .filter(Boolean)
          .join("\n\n")
      : undefined,
    step.code === undefined
      ? undefined
      : `\`\`\`${step.language}\n${step.code}\n\`\`\``,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function downloadCodeFenceLanguage(mimeType: string) {
  return mimeType.startsWith("application/json") ? "json" : "text";
}
