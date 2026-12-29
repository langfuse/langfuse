import preview from "../../../../.storybook/preview";
import { TopicSankey } from "./TopicSankey";
import { SAMPLE_TOPIC_FLOWS } from "./__tests__/topicFlows.fixtures";

const meta = preview.meta({
  component: TopicSankey,
  args: { flows: SAMPLE_TOPIC_FLOWS, showUnassigned: true },
  decorators: [
    (Story) => (
      <div className="bg-background p-6">
        <Story />
      </div>
    ),
  ],
});

export const FourFacets = meta.story({});

export const UnassignedHidden = meta.story({
  args: { showUnassigned: false },
});
