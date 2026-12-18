import { type ComponentProps } from "react";

import { InAppAgentHaloComposer } from "@/src/features/in-app-agent/components/InAppAgentHaloComposer";

const getTopicFacetCreationPrompt = (request: string) =>
  `Help me create a custom Topics facet for this request:\n\n${request}\n\nFollow the langfuse skill's facet prompt workflow in /skills/langfuse/references/topic-facet-prompts.md.`;

export function InAppAgentTopicFacetComposer(
  props: Pick<
    ComponentProps<typeof InAppAgentHaloComposer>,
    "halo" | "onSubmitted"
  >,
) {
  return (
    <InAppAgentHaloComposer
      {...props}
      label="Describe what you want to learn from your traces"
      placeholder="Ask Halo to draft a facet, e.g. why users escalate"
      submitLabel="Draft with Langfuse Halo"
      source="topic_facet"
      entryPoint="topic-facet-editor"
      buildPrompt={getTopicFacetCreationPrompt}
    />
  );
}
