import { type ComponentProps } from "react";

import { InAppAgentHaloButton } from "@/src/features/in-app-agent/components/InAppAgentHaloButton";

const getTopicFacetImprovePrompt = (facet: {
  id: string;
  name: string;
  version: number;
}) =>
  `Help me improve the instructions of the "${facet.name}" Topics facet (facetId ${facet.id}, version ${facet.version}). Follow the langfuse skill's facet prompt workflow in /skills/langfuse/references/topic-facet-prompts.md.`;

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
