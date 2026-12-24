import { cn } from "@/src/utils/tailwind";
import { PINCH_ZOOM_RATE } from "@/src/utils/panZoomGestures";
import { type ComponentProps, useState } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../.storybook/preview";
import { TopicTreemapView } from "./TopicTreemapView";
import { TopicGroupsMenu } from "./TopicGroupsMenu";
import { type UseTopicTraces } from "./facet-topics";
import {
  outcomeGroupsStory,
  resetTopicGroupView,
  sentimentGroupsStory,
  staticTopicTraces,
  statusAndLabelBadgesStory,
  storyFacet,
  useStoryGroupView,
} from "@/.storybook/fixtures/topic-story-traces";

const counts = [55, 45, 27, 23, 21, 20, 20, 18, 17, 16, 15, 15, 14, 14, 13];
const names = [
  "Langfuse user assistance",
  "Dashboard widget management",
  "Trace analysis title requests",
  "Trace and observation filtering",
  "Trace cost analysis",
  "Conversation title generation",
  "Human evaluation workflow",
  "LLM-as-a-judge evaluator setup",
  "Failure analysis and prioritization",
  "Langfuse session and trace review",
  "Weekly cost comparisons",
  "Failed trace error analysis",
  "Trace performance review",
  "Langfuse trace export",
  "Recommendation requests",
];
const LONG_DESCRIPTION =
  "Users asked the in-app assistant how to instrument their application, read traces and observations, configure evaluations and datasets, and interpret dashboard metrics. Many follow-ups asked for step-by-step guidance tailored to a specific SDK, framework, or self-hosted deployment, and several conversations combined product questions with troubleshooting of missing or delayed traces.";
const topics = names.map((name, index) => ({
  id: `topic-${index}`,
  versionId: `topic-${index}-v1`,
  runId: "run",
  groupId: null,
  name,
  description: index === 0 ? LONG_DESCRIPTION : "",
  count: counts[index],
}));
const assignedRows = topics.flatMap((topic) =>
  Array.from({ length: topic.count }, (_, index) => ({
    traceId: `${topic.id}-trace-${index}`,
    summary: `${topic.name} question ${index + 1}`,
    topicId: topic.id,
    topicName: topic.name,
    outcome: "assigned" as const,
    facetVersion: 1,
    unitStartTime: new Date(Date.now() - index * 7 * 60_000).toISOString(),
  })),
);

const rows = [
  ...assignedRows,
  ...Array.from({ length: 12 }, (_, index) => ({
    traceId: `unassigned-trace-${index}`,
    summary: `Unrelated request ${index + 1} that fit no topic`,
    topicId: null,
    topicName: null,
    outcome: "outlier" as const,
    facetVersion: 1,
    unitStartTime: new Date(Date.now() - index * 11 * 60_000).toISOString(),
  })),
];

const facet = storyFacet(
  { facetId: "intent", name: "Intent", facetVersion: 1, topics, map: null },
  rows,
);

const defaultArgs: ComponentProps<typeof TopicTreemapView> = {
  projectId: "storybook-topics",
  facet,
  useTraces: staticTopicTraces(rows),
  peekView: {
    itemType: "TRACE",
    tableName: "topics-topic-traces",
    isV4: false,
    closePeek: fn(),
  },
};

const meta = preview.meta({
  component: TopicTreemapView,
  args: defaultArgs,
  beforeEach: resetTopicGroupView,
  render: (args) => (
    <div className="flex h-screen flex-col p-2">
      <TopicTreemapView {...args} />
    </div>
  ),
});

export const Default = meta.story({});

/** Treemap on the left, traces on the right. */
export const SideBySide = meta.story({ args: { sideBySide: true } });

const manyUnassignedRows = [
  ...assignedRows,
  ...Array.from({ length: 320 }, (_, index) => ({
    traceId: `unassigned-trace-${index}`,
    summary: `Unrelated request ${index + 1} that fit no topic`,
    topicId: null,
    topicName: null,
    outcome: "outlier" as const,
    facetVersion: 1,
    unitStartTime: new Date(Date.now() - index * 3 * 60_000).toISOString(),
  })),
];

const MANY_TOPIC_NAMES = [
  "Refund status",
  "Order tracking",
  "Change shipping address",
  "Login help",
  "Invoice copy",
  "Cancel subscription",
  "Update payment method",
  "Missing items",
  "Damaged delivery",
  "Return label request",
  "Promo code not applied",
  "Delivery date change",
  "Reset password",
  "Two-factor setup",
  "Account deletion",
  "Plan upgrade",
  "Billing cycle question",
  "Gift card balance",
  "Store opening hours",
  "Product availability",
  "Size exchange",
  "Warranty claim",
  "Price match request",
  "Loyalty points",
  "Order cancellation",
  "Duplicate charge",
  "Tax invoice",
  "Bulk order quote",
  "Pickup location",
  "Driver contact",
  "Late delivery",
  "Wrong item sent",
  "Email preferences",
  "Language settings",
  "API key question",
  "Data export",
  "Accessibility request",
  "Feedback on app",
  "Partnership inquiry",
  "Job application",
];
const manyTopics = Array.from({ length: 40 }, (_, index) => ({
  id: `many-${index}`,
  versionId: `many-${index}-v1`,
  runId: "run",
  groupId: null,
  name: MANY_TOPIC_NAMES[index],
  description: "",
  count: Math.max(2, Math.round(120 / (index + 1))),
}));
const manyRows = manyTopics.flatMap((topic) =>
  Array.from({ length: topic.count }, (_, index) => ({
    traceId: `${topic.id}-trace-${index}`,
    summary: `${topic.name} request ${index + 1}`,
    topicId: topic.id,
    topicName: topic.name,
    outcome: "assigned" as const,
    facetVersion: 1,
    unitStartTime: new Date(Date.now() - index * 4 * 60_000).toISOString(),
  })),
);

/** Forty clusters: small tiles drop the count, then the name, keeping both in the tooltip. */
const manyTopic = { ...topics[0], count: 350 };
const bigTopicRows = Array.from({ length: manyTopic.count }, (_, index) => ({
  ...assignedRows[0],
  traceId: `${manyTopic.id}-many-${index}`,
  summary: `${manyTopic.name} question ${index + 1}`,
}));

/** One topic with 350 traces; its list adds 100 rows each time you scroll near the end. */
export const ManyTraces = meta.story({
  args: {
    sideBySide: true,
    facet: {
      ...facet,
      rows: [
        ...bigTopicRows,
        ...rows.filter((row) => row.topicId !== manyTopic.id),
      ],
      topics: [manyTopic, ...topics.slice(1)],
      usableCount: bigTopicRows.length + rows.length - topics[0].count,
    },
  },
});

export const ManyClusters = meta.story({
  args: {
    facet: {
      ...facet,
      topics: manyTopics,
      rows: manyRows,
      usableCount: manyRows.length,
    },
  },
});

/** About half of the traces fit no topic; Unassigned stays at ~10% of the area. */
export const LargeUnassigned = meta.story({
  args: {
    facet: {
      ...facet,
      rows: manyUnassignedRows,
      usableCount: manyUnassignedRows.length,
    },
  },
});

const issueTopics = [
  { name: "Incomplete runs with undelivered results", count: 40 },
  { name: "Research halted before handback report", count: 35 },
  { name: "Unfinished work with unverified checks", count: 35 },
  { name: "Run stopped before delivering final report", count: 18 },
  { name: "Run halted before delivering requested report", count: 18 },
  { name: "Partial answers without follow-up", count: 16 },
].map((topic, index) => ({
  ...topic,
  id: `issue-${index}`,
  versionId: `issue-${index}-v1`,
  runId: "run",
  groupId: null,
  description: "",
}));

export const LongNamesOnShortTiles = meta.story({
  name: "Long names on short tiles",
  args: {
    facet: {
      ...facet,
      facetId: "issues",
      name: "Issues",
      topics: issueTopics,
      rows: [
        ...issueTopics.flatMap((topic) =>
          Array.from({ length: topic.count }, (_, index) => ({
            ...assignedRows[0],
            traceId: `${topic.id}-trace-${index}`,
            summary: `${topic.name} ${index + 1}`,
            topicId: topic.id,
            topicName: topic.name,
          })),
        ),
        ...Array.from({ length: 261 }, (_, index) => ({
          ...rows[rows.length - 1],
          traceId: `issues-unassigned-${index}`,
        })),
      ],
    },
  },
  render: (args) => (
    <div className="flex flex-col" style={{ width: 1736, height: 1000 }}>
      <TopicTreemapView {...args} />
    </div>
  ),
});

export const SelectTopic = meta.story({
  name: "(Test) Selecting a tile lists its traces, selecting it again lists all",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const tile = await canvas.findByRole("button", {
      name: "Trace cost analysis, 21 traces",
    });
    // The list remounts per selection, so it is looked up again each time.
    const traceList = () =>
      within(canvas.getByRole("region", { name: "Topic traces" }));
    await expect(
      traceList().getByRole("heading", { name: "All traces" }),
    ).toBeVisible();
    await userEvent.click(tile);
    await expect(tile).toHaveAttribute("aria-pressed", "true");
    await expect(
      await traceList().findByRole("heading", { name: /Trace cost analysis/ }),
    ).toBeVisible();
    await userEvent.click(tile);
    await expect(tile).toHaveAttribute("aria-pressed", "false");
    await expect(
      await traceList().findByRole("heading", { name: "All traces" }),
    ).toBeVisible();
  },
});

export const ZoomTreemap = meta.story({
  name: "(Test) Control scroll zooms tiles and reset restores them",
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const tile = await canvas.findByRole("button", {
      name: "Trace cost analysis, 21 traces",
    });
    const area = () => {
      const rect = tile.getBoundingClientRect();
      return rect.width * rect.height;
    };
    const before = area();
    await expect(
      canvas.queryByRole("button", { name: "Reset zoom" }),
    ).not.toBeInTheDocument();
    const start = tile.getBoundingClientRect();
    const at = {
      clientX: start.left + start.width / 2,
      clientY: start.top + start.height / 2,
    };
    tile.dispatchEvent(
      new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        deltaY: -1 / PINCH_ZOOM_RATE,
        ...at,
      }),
    );
    // One zoom level doubles the treemap height, so every tile gets about twice the area.
    await waitFor(() => expect(area() / before).toBeGreaterThan(1.8));
    // The layout reflows, but the tile under the cursor stays in view.
    const zoomed = tile.getBoundingClientRect();
    const visible = canvas
      .getByRole("region", { name: "Topics" })
      .parentElement!.getBoundingClientRect();
    await expect(zoomed.bottom).toBeGreaterThan(visible.top);
    await expect(zoomed.top).toBeLessThan(visible.bottom);
    await userEvent.click(canvas.getByRole("button", { name: "Reset zoom" }));
    await waitFor(() => expect(area()).toBeCloseTo(before, 0));
    await expect(
      canvas.queryByRole("button", { name: "Reset zoom" }),
    ).not.toBeInTheDocument();
  },
});

export const DescriptionTooltipWhenClipped = meta.story({
  name: "(Test) Hover shows the full text only when clipped",
  render: (args) => (
    <div className="flex flex-col" style={{ width: 720, height: 900 }}>
      <TopicTreemapView {...args} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // No tile is picked at first, so pick the topic with the long description.
    await userEvent.click(
      await canvas.findByRole("button", {
        name: "Langfuse user assistance, 55 traces",
      }),
    );
    const list = within(canvas.getByRole("region", { name: "Topic traces" }));
    const title = await list.findByRole("heading", {
      name: "Langfuse user assistance",
    });
    const description = list.getByText(LONG_DESCRIPTION);
    // The title lives on the name span, not the heading.
    const name = within(title).getByText("Langfuse user assistance");
    await userEvent.hover(name);
    await userEvent.hover(description);
    await waitFor(() =>
      expect(description).toHaveAttribute("title", LONG_DESCRIPTION),
    );
    await expect(name).not.toHaveAttribute("title");
  },
});

function GroupedTreemap({
  story,
  height,
  ...args
}: ComponentProps<typeof TopicTreemapView> & {
  story: typeof sentimentGroupsStory;
  height?: number;
}) {
  const { groups, unassigned, controls } = useStoryGroupView(story.facet);
  return (
    <div
      className={cn("flex flex-col p-2", !height && "h-screen")}
      style={{ height }}
    >
      <div className="flex justify-end gap-2 pb-2">
        <TopicGroupsMenu
          groups={groups}
          total={story.facet.counts.total}
          controls={controls}
          unassigned={unassigned}
          showLayout
          status="Clusters processed 4h ago"
        />
      </div>
      <TopicTreemapView
        {...args}
        facet={story.facet}
        useTraces={story.useTraces}
        showUnassigned={controls.grouped || controls.showUnassigned}
        groupControls={controls.grouped ? controls : undefined}
      />
    </div>
  );
}

const groupedStory = (story: typeof sentimentGroupsStory, height?: number) => ({
  beforeEach: resetTopicGroupView,
  render: (args: ComponentProps<typeof TopicTreemapView>) => (
    <GroupedTreemap {...args} story={story} height={height} />
  ),
});

/** Short, medium, and long category labels on the treemap; Unassigned in the rail lists the traces with status badges. */
export const StatusAndLabelBadges = meta.story({
  ...groupedStory(statusAndLabelBadgesStory),
});

/** Labels first: Neutral and Unassigned are collapsed by default and wait in the rail; the menu puts Unassigned on the map. */
export const GroupedLabels = meta.story({
  name: "(Test) Labels first, with collapsed items in the rail",
  ...groupedStory(sentimentGroupsStory),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("button", { name: /^Negative, 9 topics/ }),
    ).toBeVisible();
    const rail = canvas.getByRole("list", { name: "Other groups" });
    await expect(
      within(rail).getByRole("button", { name: /^Neutral/ }),
    ).toBeVisible();
    await expect(
      within(rail).getByRole("button", { name: /^Unassigned/ }),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Show 2/4 labels" }),
    );
    await userEvent.click(
      await within(document.body).findByRole("button", {
        name: "Show Unassigned in map",
      }),
    );
    await expect(
      await canvas.findByRole("button", { name: /^Unassigned, 24 traces/ }),
    ).toBeVisible();
    await expect(
      within(rail).queryByRole("button", { name: /^Unassigned/ }),
    ).not.toBeInTheDocument();
  },
});

/** Generated parent topics, with the smallest groups kept at a readable size. */
export const GroupedParents = meta.story({
  name: "(Test) Generated groups keep small groups readable",
  ...groupedStory(outcomeGroupsStory),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("button", {
        name: /^Plan and quota restrictions, 2 topics/,
      }),
    ).toBeVisible();
  },
});

/** The first shown group starts selected; a tile selects its group, and a second click or Escape selects none. */
export const SelectGroup = meta.story({
  name: "(Test) A selected group lists its topics, largest first and sortable; no group selected lists every topic with its group",
  ...groupedStory(outcomeGroupsStory),
  play: async ({ canvas }) => {
    const first = await canvas.findByRole("button", {
      name: /^Interrupted before a response, 4 topics/,
    });
    await expect(first).toHaveAttribute("aria-pressed", "true");
    const topicNames = (table: HTMLElement) =>
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getAllByRole("cell")[0].textContent);
    const firstTopics = canvas.getByRole("table", {
      name: "Topics in Interrupted before a response",
    });
    await expect(topicNames(firstTopics)).toEqual([
      "User stopped the generation",
      "Session closed mid-stream",
      "Client timeout during streaming",
      "Request cancelled after retry",
    ]);
    await userEvent.click(
      within(firstTopics).getByRole("button", { name: "Topic" }),
    );
    await expect(topicNames(firstTopics)[0]).toBe(
      "Client timeout during streaming",
    );
    const second = canvas.getByRole("button", {
      name: /^Generation ended without output, 3 topics/,
    });
    await userEvent.click(second);
    await expect(second).toHaveAttribute("aria-pressed", "true");
    await expect(first).toHaveAttribute("aria-pressed", "false");
    await expect(
      within(
        await canvas.findByRole("table", {
          name: "Topics in Generation ended without output",
        }),
      ).getAllByRole("columnheader", { hidden: true }),
    ).toHaveLength(2);
    await userEvent.click(second);
    await expect(second).toHaveAttribute("aria-pressed", "false");
    // Every group's topics, with a column naming each topic's group.
    const allTopics = await canvas.findByRole("table", { name: "All topics" });
    await expect(
      within(allTopics).getAllByRole("columnheader", { hidden: true }),
    ).toHaveLength(3);
    await expect(within(allTopics).getAllByRole("row")).toHaveLength(26);
    await userEvent.click(first);
    await expect(first).toHaveAttribute("aria-pressed", "true");
    await userEvent.keyboard("{Escape}");
    await expect(first).toHaveAttribute("aria-pressed", "false");
    await expect(
      await canvas.findByRole("heading", { name: /^All topics/ }),
    ).toBeVisible();
  },
});

/** Stands in for the page's trace peek: the banner slot sits above the view. */
function GroupedTreemapWithPeek({
  story = outcomeGroupsStory,
  ...args
}: ComponentProps<typeof TopicTreemapView> & {
  story?: typeof outcomeGroupsStory;
}) {
  const [bannerSlot, setBannerSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <div ref={setBannerSlot} />
      <GroupedTreemap
        {...args}
        story={story}
        peekHost={{ bannerSlot, widthTargetRef: () => undefined }}
      />
    </>
  );
}

/** A topic row opens the topic's first trace; the banner over the peeked trace steps to the next one. */
export const OpenTopicTrace = meta.story({
  name: "(Test) A topic row opens the topic's first trace, and the banner steps to the next",
  beforeEach: resetTopicGroupView,
  args: { peekView: { ...defaultArgs.peekView, openPeek: fn() } },
  // The peek is already on the topic's first trace, as after the row click.
  parameters: {
    nextjs: { router: { query: { peek: "interrupted-topic-0-trace-0" } } },
  },
  render: (args) => <GroupedTreemapWithPeek {...args} />,
  play: async ({ canvas, args }) => {
    const topic = await canvas.findByRole("button", {
      name: "User stopped the generation",
    });
    await expect(
      canvas.queryByRole("button", { name: "Next trace" }),
    ).not.toBeInTheDocument();
    await userEvent.click(topic);
    await expect(topic).toHaveAttribute("aria-pressed", "true");
    await waitFor(() =>
      expect(args.peekView.openPeek).toHaveBeenLastCalledWith(
        "interrupted-topic-0-trace-0",
      ),
    );
    await expect(canvas.getByText("1 of 48 traces")).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Previous trace" }),
    ).toBeDisabled();
    await userEvent.click(canvas.getByRole("button", { name: "Next trace" }));
    await expect(args.peekView.openPeek).toHaveBeenLastCalledWith(
      "interrupted-topic-0-trace-1",
    );
  },
});

/** Traces arrive one per page, so the first "next" has to load its trace. */
const onePerPageStory = {
  ...outcomeGroupsStory,
  useTraces: staticTopicTraces(outcomeGroupsStory.rows, 1),
};

/** A step past the loaded traces loads the next page and opens its trace. */
export const StepPastLoadedTraces = meta.story({
  name: "(Test) Next past the loaded traces loads the next page and opens its trace",
  beforeEach: resetTopicGroupView,
  args: { peekView: { ...defaultArgs.peekView, openPeek: fn() } },
  parameters: {
    nextjs: { router: { query: { peek: "interrupted-topic-0-trace-0" } } },
  },
  render: (args) => (
    <GroupedTreemapWithPeek {...args} story={onePerPageStory} />
  ),
  play: async ({ canvas, args }) => {
    await userEvent.click(
      await canvas.findByRole("button", {
        name: "User stopped the generation",
      }),
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: "Next trace" }),
    );
    await waitFor(() =>
      expect(args.peekView.openPeek).toHaveBeenLastCalledWith(
        "interrupted-topic-0-trace-1",
      ),
    );
  },
});

/** Topic traces fail to load; every other list is empty. */
const failingTopicTracesStory = {
  ...outcomeGroupsStory,
  useTraces: ((query) => ({
    rows: [],
    isLoading: false,
    isLoadingMore: false,
    error: query?.topicIds ? "Request failed" : null,
    hasMore: false,
    loadMore: () => undefined,
  })) satisfies UseTopicTraces,
};

/** A picked topic whose traces fail to load shows the trace list with its error, not a silent topic list. */
export const TopicTracesFail = meta.story({
  name: "(Test) A picked topic whose traces fail to load shows the trace list",
  beforeEach: resetTopicGroupView,
  render: (args) => (
    <GroupedTreemapWithPeek {...args} story={failingTopicTracesStory} />
  ),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", {
        name: "User stopped the generation",
      }),
    );
    await expect(
      await canvas.findByRole("heading", {
        name: /User stopped the generation/,
      }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("region", { name: "Topics" }),
    ).not.toBeInTheDocument();
  },
});

/** Picking a collapsed group in the rail selects it; it stays collapsed in the rail. */
export const SelectCollapsedGroup = meta.story({
  name: "(Test) Picking a collapsed group in the rail lists its topics and keeps it collapsed",
  ...groupedStory(sentimentGroupsStory),
  play: async ({ canvas }) => {
    const rail = await canvas.findByRole("list", { name: "Other groups" });
    const neutral = within(rail).getByRole("button", { name: /^Neutral/ });
    await userEvent.click(neutral);
    await expect(neutral).toHaveAttribute("aria-pressed", "true");
    await expect(
      await canvas.findByRole("table", { name: "Topics in Neutral" }),
    ).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await expect(neutral).toHaveAttribute("aria-pressed", "false");
    await expect(
      canvas.getByRole("button", { name: "Show 2/4 labels" }),
    ).toBeVisible();
  },
});

/** Every topic at once, framed by its group. */
export const AllTopicsLayout = meta.story({
  name: "(Test) All topics layout frames topics by group",
  ...groupedStory(outcomeGroupsStory),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Show 8/9 groups" }),
    );
    const body = within(document.body);
    await userEvent.click(await body.findByRole("tab", { name: "Topics" }));
    await expect(
      await canvas.findByRole("group", {
        name: "Interrupted before a response",
      }),
    ).toBeVisible();
  },
});

/** Hiding a group in the menu moves it to the rail; Reset brings back the defaults. */
export const HideGroupFromMenu = meta.story({
  name: "(Test) Hiding a group in the menu removes its tile",
  ...groupedStory(sentimentGroupsStory),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Show 2/4 labels" }),
    );
    const body = within(document.body);
    await userEvent.click(
      await body.findByRole("button", { name: "Hide Negative from map" }),
    );
    await waitFor(() =>
      expect(
        canvas.queryByRole("button", { name: /^Negative, 9 topics/ }),
      ).not.toBeInTheDocument(),
    );
    await expect(
      canvas.getByRole("button", { name: "Show 1/4 labels" }),
    ).toBeVisible();
  },
});

/** A hidden group cannot stay selected, and no other group takes its place. */
export const HideSelectedGroup = meta.story({
  name: "(Test) Hiding the selected group selects none",
  ...groupedStory(sentimentGroupsStory),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: /^Positive, \d+ topics/ }),
    );
    await expect(
      await canvas.findByRole("table", { name: "Topics in Positive" }),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: /^Show \d+\/\d+ labels$/ }),
    );
    await userEvent.click(
      await within(document.body).findByRole("button", {
        name: "Hide Positive from map",
      }),
    );
    await expect(
      await canvas.findByRole("table", { name: "All topics" }),
    ).toBeVisible();
  },
});

/** Generated groups can be switched off in the menu; the button stays to switch them back on. */
export const UngroupFromMenu = meta.story({
  name: "(Test) Flat in the menu lists the topics ungrouped and Grouped brings the groups back",
  ...groupedStory(outcomeGroupsStory),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Show 8/9 groups" }),
    );
    const body = within(document.body);
    await userEvent.click(await body.findByRole("tab", { name: "Flat" }));
    await expect(
      await canvas.findByRole("button", {
        name: /^User stopped the generation, 48 traces/,
      }),
    ).toBeVisible();
    await expect(
      canvas.queryByRole("button", {
        name: /^Interrupted before a response, 4 topics/,
      }),
    ).not.toBeInTheDocument();
    // Flat has no rail, so Unassigned starts on the map and its traces stay listed.
    await expect(
      canvas.getByRole("button", { name: /^Unassigned, 30 traces/ }),
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: /Groups: off/ }),
    ).toBeVisible();
    await userEvent.click(await body.findByRole("tab", { name: "Grouped" }));
    await expect(
      await canvas.findByRole("button", {
        name: /^Interrupted before a response, 4 topics/,
      }),
    ).toBeVisible();
  },
});

/** A short rail puts what does not fit behind "N more"; picking one there selects it. */
export const RailOverflow = meta.story({
  name: "(Test) A full rail moves the rest behind N more",
  ...groupedStory(outcomeGroupsStory, 420),
  play: async ({ canvas }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: "Show 8/9 groups" }),
    );
    const body = within(document.body);
    for (const name of [
      "Interrupted before a response",
      "Plan and quota restrictions",
    ])
      await userEvent.click(
        await body.findByRole("button", { name: `Hide ${name} from map` }),
      );
    await userEvent.keyboard("{Escape}");
    const rail = await canvas.findByRole("list", { name: "Other groups" });
    await userEvent.click(
      await within(rail).findByRole("button", { name: /^\d+ more/ }),
    );
    await userEvent.click(
      await body.findByRole("menuitem", {
        name: /Plan and quota restrictions/,
      }),
    );
    await expect(
      await canvas.findByRole("heading", {
        name: /Plan and quota restrictions/,
      }),
    ).toBeVisible();
  },
});
