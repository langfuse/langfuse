import { type ComponentProps } from "react";
import { expect, fn } from "storybook/test";
import preview from "../../../.storybook/preview";
import { TopicTraceList } from "./TopicTraceList";

const rows = Array.from({ length: 12 }, (_, index) => ({
  traceId: `trace-${index}`,
  summary: `Restore mobile data after a plan change, request ${index + 1}`,
  topicId: "topic",
  topicName: "Restore mobile data connectivity and speed",
  outcome: "assigned" as const,
  facetVersion: 1,
  unitStartTime: new Date(Date.now() - index * 7 * 60_000).toISOString(),
}));

const defaultArgs: ComponentProps<typeof TopicTraceList> = {
  projectId: "storybook-topics",
  title: "Restore mobile data connectivity and speed",
  description:
    "The user wants to restore or troubleshoot their phone's mobile data connectivity and get excellent internet speed.",
  swatchColor: "#f0a8d0",
  titleBadge: {
    text: "Fix slow mobile data speed, MMS and connectivity",
    color: "pink",
  },
  traces: {
    rows,
    isLoading: false,
    isLoadingMore: false,
    error: null,
    hasMore: false,
    loadMore: fn(),
  },
  totalCount: 92,
  shareOf: 4600,
  peekView: {
    itemType: "TRACE",
    tableName: "topics-topic-traces",
    isV4: false,
    closePeek: fn(),
  },
};

const meta = preview.meta({
  component: TopicTraceList,
  args: defaultArgs,
  render: (args) => (
    <div className="flex h-96 w-[40rem] flex-col border">
      <TopicTraceList {...args} />
    </div>
  ),
});

/** Full-width lists keep the group beside the topic name. */
export const GroupInline = meta.story({});

/** Beside the scatter the list is narrow, so the group sits below the name. */
export const GroupBelowName = meta.story({
  name: "(Test) A group below the name leaves the topic name its full width",
  args: {
    titleBadge: { ...defaultArgs.titleBadge!, ownLine: true },
  },
  play: async ({ canvas }) => {
    const name = canvas.getByText(
      "Restore mobile data connectivity and speed",
      {
        selector: "h3 span",
      },
    );
    const group = canvas.getByText(
      "Fix slow mobile data speed, MMS and connectivity",
    );
    await expect(name.scrollWidth).toBeLessThanOrEqual(name.clientWidth);
    await expect(group.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      name.getBoundingClientRect().bottom,
    );
  },
});
