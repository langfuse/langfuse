import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { TopicGroupsMenu } from "../TopicGroupsMenu";
import { TopicGroupScatter } from "./TopicGroupScatter";
import {
  outcomeGroupsStory,
  resetTopicGroupView,
  sentimentGroupsStory,
  useStoryGroupView,
} from "@/.storybook/fixtures/topic-story-traces";

function GroupedScatter({ story }: { story: typeof sentimentGroupsStory }) {
  const { groups, unassigned, controls } = useStoryGroupView(story.facet);
  const [pickedTopic, setPickedTopic] = useState<string | null>(null);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  return (
    <div className="flex h-screen flex-col p-2">
      <div className="flex justify-end gap-2 pb-2">
        <TopicGroupsMenu
          groups={groups}
          total={story.facet.counts.total}
          controls={controls}
          unassigned={unassigned}
          showLayout={false}
        />
      </div>
      <TopicGroupScatter
        mapKey={story.facet.facetId}
        total={story.facet.counts.total}
        groups={groups}
        unassigned={unassigned}
        controls={controls}
        query={{ data: story.map, error: null }}
        pickedTopic={pickedTopic}
        onSelectTopic={setPickedTopic}
        onSelectTrace={setSelectedTraceId}
        selectedTraceId={selectedTraceId}
      />
    </div>
  );
}

const meta = preview.meta({
  component: GroupedScatter,
  args: { story: outcomeGroupsStory },
  beforeEach: resetTopicGroupView,
});

/** Zoomed out, each generated parent topic is one cluster. */
export const Groups = meta.story({});

/** Labels; Neutral is collapsed by default and waits under the map until picked. */
export const Labels = meta.story({
  name: "(Test) Picking a collapsed label shows it on the map",
  args: { story: sentimentGroupsStory },
  play: async ({ canvas }) => {
    const rail = await canvas.findByRole("list", { name: "Other groups" });
    await userEvent.click(
      within(rail).getByRole("button", { name: /^Neutral/ }),
    );
    await expect(
      await canvas.findByRole("button", { name: /Labels: 3 of 3 shown/ }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("list", { name: "Other groups" }),
    ).not.toBeInTheDocument();
  },
});

/** An open group shows its topics in the group's color. */
export const OpenGroup = meta.story({
  name: "(Test) Opening a group zooms into it, Escape zooms out",
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: /Groups: 8 of 8 shown/ }),
    );
    await userEvent.click(
      await within(document.body).findByRole("button", {
        name: "Interrupted before a response",
      }),
    );
    await expect(
      await canvas.findByRole("button", {
        name: /Groups: Interrupted before a response/,
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Back to all groups" }),
    ).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect(
      await canvas.findByRole("button", { name: /Groups: 8 of 8 shown/ }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: "Back to all groups" }),
    ).not.toBeInTheDocument();
  },
});
