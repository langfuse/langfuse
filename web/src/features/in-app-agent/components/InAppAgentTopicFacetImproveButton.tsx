import { type ComponentProps } from "react";

import { InAppAgentHaloButton } from "@/src/features/in-app-agent/components/InAppAgentHaloButton";

const getTopicFacetImprovePrompt = (facet: {
  id: string;
  name: string;
  version: number;
}) =>
  `Help me improve the instructions of the "${facet.name}" Topics facet (facetId ${facet.id}, version ${facet.version}). Use the langfuse skill's guidance on writing Topics facet prompts.`;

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
