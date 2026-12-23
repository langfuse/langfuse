import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { TopicGroupsMenu } from "../TopicGroupsMenu";
import { TopicTraceList } from "../TopicTraceList";
import { TopicsSplit } from "../TopicsSplit";
import { type TopicTraceQuery } from "../facet-topics";
import { UNASSIGNED_TOPIC_ID } from "../prepare-topic-display";
import { facetLabelColors } from "../topic-status-badges";
import { TopicGroupScatter } from "./TopicGroupScatter";
import {
  outcomeGroupsStory,
  resetTopicGroupView,
  sentimentGroupsStory,
  statusAndLabelBadgesStory,
  useStoryGroupView,
} from "@/.storybook/fixtures/topic-story-traces";

function GroupedScatter({
  story,
  showTraceList = false,
}: {
  story: typeof sentimentGroupsStory;
  showTraceList?: boolean;
}) {
  const { groups, unassigned, controls } = useStoryGroupView(
    story.facet,
    "scatter",
  );
  const [pickedTopic, setPickedTopic] = useState<string | null>(null);
  const [selectedTraceId, setSelectedTraceId] = useState<string | null>(null);
  const open = groups.find((group) => group.id === controls.openGroupId);
  const selected =
    pickedTopic === UNASSIGNED_TOPIC_ID
      ? unassigned
      : open?.topics.find((topic) => topic.id === pickedTopic);
  const listed = selected ?? open;
  const topics = groups.flatMap((group) => group.topics);
  if (unassigned) topics.push(unassigned);
  const ids = selected ? [selected.id] : open?.topics.map((topic) => topic.id);
  const query: TopicTraceQuery = {};
  if (selected?.id === UNASSIGNED_TOPIC_ID) query.assigned = false;
  else if (ids) query.topicIds = { operator: "any of", values: ids };
  const traces = story.useTraces(showTraceList ? query : null);

  const scatter = (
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
  );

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
      {showTraceList ? (
        <TopicsSplit
          id="topics-scatter-badges-split"
          orientation="horizontal"
          defaultTopicsSize="45%"
          topics={scatter}
          traces={
            <TopicTraceList
              key={listed?.id}
              rowHeightKey="topicTracesScatterStory"
              projectId="storybook-topics"
              title={listed?.name ?? "All traces"}
              description={selected?.description}
              swatchColor={listed?.color}
              titleBadge={
                selected &&
                open && {
                  text: open.name,
                  color: open.badgeColor,
                  ownLine: true,
                }
              }
              traces={traces}
              totalCount={traces.rows.length}
              shareOf={listed && story.facet.counts.total}
              topicColors={
                new Map(topics.map((topic) => [topic.id, topic.color]))
              }
              labelColors={facetLabelColors(story.facet, groups)}
              peekView={{
                itemType: "TRACE",
                tableName: "topics-scatter-traces",
                isV4: false,
                closePeek: fn(),
              }}
            />
          }
        />
      ) : (
        scatter
      )}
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

/** Scatter map beside the narrow trace list with short, medium, and very long category labels and status badges. */
export const WithTraceListBadges = meta.story({
  args: { story: statusAndLabelBadgesStory, showTraceList: true },
});

/** Labels; Neutral is collapsed by default and waits under the map until picked. */
export const Labels = meta.story({
  name: "(Test) Picking a collapsed label opens it",
  args: { story: sentimentGroupsStory },
  play: async ({ canvas }) => {
    const rail = await canvas.findByRole("list", { name: "Other groups" });
    await userEvent.click(
      within(rail).getByRole("button", { name: /^Neutral/ }),
    );
    await expect(
      await canvas.findByRole("button", { name: /^Labels: Neutral/ }),
    ).toBeVisible();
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
