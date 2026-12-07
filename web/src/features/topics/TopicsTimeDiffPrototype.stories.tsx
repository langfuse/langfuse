import preview from "@/.storybook/preview";
import { expect, userEvent, within } from "storybook/test";
import { TopicsTimeDiffPrototype } from "@/.storybook/prototypes/topics-time-diff/TopicsTimeDiffPrototype";

const meta = preview.meta({
  component: TopicsTimeDiffPrototype,
  parameters: {
    layout: "fullscreen",
  },
});

export const V1MorphingBarTreemap = meta.story({
  args: {
    initialIteration: "v1-morphing-bar",
    initialView: "treemap",
    initialComparePreset: "7d",
    initialSelectedTopicId: "stale-rag-kb",
  },
});

export const V1MorphingBarHoverDetails = meta.story({
  args: {
    initialIteration: "v1-morphing-bar",
    initialView: "treemap",
    initialComparePreset: "7d",
    initialSelectedTopicId: "stale-rag-kb",
    initialGrowthHoverOpen: true,
    initialDisappearedHoverOpen: true,
  },
});

export const V1MorphingBarTimeMachine = meta.story({
  args: {
    initialIteration: "v1-morphing-bar",
    initialView: "treemap",
    initialComparePreset: "7d",
    initialTimeMachineActive: true,
    initialRunIndex: 5,
    initialSelectedTopicId: "tool-timeout-rate-limit",
  },
});

export const V2PersistentBarWithScatterAndScrubber = meta.story({
  args: {
    initialIteration: "v2-persistent-scrubber",
    initialView: "scatter",
    initialComparePreset: "7d",
    initialSortBy: "growth_desc",
    initialTimeMachineActive: true,
    initialSelectedTopicId: "stale-rag-kb",
  },
});

export const V3QuietOptInDefault = meta.story({
  args: {
    initialIteration: "v3-quiet-opt-in",
    initialView: "treemap",
    initialComparePreset: "7d",
    initialShowDiff: false,
    initialSelectedTopicId: "stale-rag-kb",
  },
});

export const TestDedicatedBarHoverAndTimeMachine = meta.story({
  name: "(Test) Dedicated diff bar, hover cards, and time machine",
  args: {
    initialIteration: "v1-morphing-bar",
    initialView: "treemap",
    initialComparePreset: "7d",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("heading", { name: "Topics" })).toBeVisible();

    await userEvent.click(
      canvas.getByRole("button", { name: /Disappeared \(/i }),
    );
    await expect(
      canvas.getByRole("dialog", { name: "Disappeared topics" }),
    ).toBeVisible();

    await userEvent.click(
      canvas.getByRole("button", { name: /Growth details:/i }),
    );
    await expect(
      canvas.getByRole("dialog", { name: "Topic growth details" }),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Time machine" }));
    await expect(
      canvas.getByRole("slider", { name: "Scrub clustering runs" }),
    ).toBeVisible();
  },
});
