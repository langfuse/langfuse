import { useState } from "react";
import { DEFAULT_TOPIC_FACETS } from "@langfuse/shared/topics";
import preview from "../../../../.storybook/preview";
import {
  EMPTY_FACET_DRAFT,
  facetDraftFromFacet,
  type FacetDraft,
} from "../topic-facet-draft";
import { TopicFacetForm } from "./TopicFacetForm";

const sentiment = DEFAULT_TOPIC_FACETS.find((f) => f.name === "Sentiment")!;
const sentimentDraft = facetDraftFromFacet({
  name: sentiment.name,
  description: sentiment.description,
  versions: [sentiment],
});

const meta = preview.meta({
  component: TopicFacetForm,
  render: function Render(args) {
    const [draft, setDraft] = useState<FacetDraft>(args.draft);
    return <TopicFacetForm {...args} draft={draft} onChange={setDraft} />;
  },
});

export const New = meta.story({
  args: {
    draft: EMPTY_FACET_DRAFT,
    onChange: () => undefined,
    readOnly: false,
    startFrom: {
      options: DEFAULT_TOPIC_FACETS.map(({ name }) => ({ id: name, name })),
      selectedId: null,
      onSelect: () => undefined,
    },
  },
});

export const BuiltInReadOnly = meta.story({
  args: { draft: sentimentDraft, onChange: () => undefined, readOnly: true },
});
