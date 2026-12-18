import { type ComponentProps } from "react";

import { InAppAgentHaloComposer } from "@/src/features/in-app-agent/components/InAppAgentHaloComposer";

const getTopicFacetCreationPrompt = (request: string) =>
  `Help me create a custom Topics facet for this request:\n\n${request}\n\nCheck the existing facets first so you do not duplicate one, and confirm with me what each trace should be summarized by. Then draft the facet prompt, with labels only if they help. Test the draft with testTopicFacet on a few relevant traces, show me the results, and create the facet only after I confirm.`;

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
