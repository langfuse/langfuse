import { type ComponentProps } from "react";

import { InAppAgentHaloButton } from "@/src/features/in-app-agent/components/InAppAgentHaloButton";
import { InAppAgentHaloComposer } from "@/src/features/in-app-agent/components/InAppAgentHaloComposer";

// The langfuse skill owns the facet workflow: duplicate check, draft, test, approval.
const FACET_SKILL =
  "Follow the langfuse skill's facet prompt workflow in /skills/langfuse/references/topic-facet-prompts.md.";

const getTopicFacetCreationPrompt = (request: string) =>
  `Help me create a custom Topics facet for this request:\n\n${request}\n\n${FACET_SKILL}`;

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

const getTopicFacetImprovePrompt = (facet: {
  id: string;
  name: string;
  version: number;
}) =>
  `Help me improve the instructions of the "${facet.name}" Topics facet (facetId ${facet.id}, version ${facet.version}). ${FACET_SKILL}`;

/** Opens Halo to iterate on an existing facet's instructions. */
export function InAppAgentTopicFacetImproveButton({
  halo,
  facet,
}: Pick<ComponentProps<typeof InAppAgentHaloButton>, "halo"> & {
  facet: Parameters<typeof getTopicFacetImprovePrompt>[0];
}) {
  return (
    <InAppAgentHaloButton
      halo={halo}
      text="Improve with Halo"
      source="topic_facet"
      entryPoint="topic-facet-editor"
      prompt={getTopicFacetImprovePrompt(facet)}
    />
  );
}
