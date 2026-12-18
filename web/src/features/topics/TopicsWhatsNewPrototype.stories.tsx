import preview from "@/.storybook/preview";
import { expect, userEvent, within } from "storybook/test";
import { TopicsWhatsNewPrototype } from "@/.storybook/prototypes/topics-whats-new/TopicsWhatsNewPrototype";

const meta = preview.meta({
  component: TopicsWhatsNewPrototype,
  parameters: {
    layout: "fullscreen",
  },
});

export const InteractiveComparison = meta.story({
  args: {
    initialVersion: "v4-recommended",
    initialView: "treemap",
    initialFacet: "issues",
    initialBaseline: "yesterday",
    showVersionBar: true,
  },
});

export const V1DiffOverlayTreemap = meta.story({
  args: {
    initialVersion: "v1-diff-overlay",
    initialView: "treemap",
    initialHighlightChanges: true,
    showVersionBar: true,
  },
});

export const V1DiffOverlayScatter = meta.story({
  args: {
    initialVersion: "v1-diff-overlay",
    initialView: "scatter",
    initialHighlightChanges: true,
    showVersionBar: true,
  },
});

export const V2MorningBriefingRail = meta.story({
  args: {
    initialVersion: "v2-briefing-rail",
    initialView: "treemap",
    showVersionBar: true,
  },
});

export const V3StructuralDiffTreemap = meta.story({
  args: {
    initialVersion: "v3-structural-diff",
    initialView: "treemap",
    showVersionBar: true,
  },
});

export const V3GhostOverlayScatter = meta.story({
  args: {
    initialVersion: "v3-structural-diff",
    initialView: "scatter",
    showVersionBar: true,
  },
});

export const V4RecommendedBriefOpen = meta.story({
  args: {
    initialVersion: "v4-recommended",
    initialView: "treemap",
    initialHighlightChanges: true,
    initialBriefOpen: true,
    showVersionBar: true,
  },
});

export const V4RecommendedScatterLens = meta.story({
  args: {
    initialVersion: "v4-recommended",
    initialView: "scatter",
    initialHighlightChanges: true,
    showVersionBar: true,
  },
});

export const TestVersionAndViewSwitching = meta.story({
  name: "(Test) Version, diff lens, and Halo explanation switching",
  args: {
    initialVersion: "v4-recommended",
    initialView: "treemap",
    showVersionBar: true,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await expect(canvas.getByRole("heading", { name: "Topics" })).toBeVisible();

    const highlightBtn = canvas.getByRole("button", {
      name: "Highlight changes",
    });
    await userEvent.click(highlightBtn);
    await expect(
      canvas.getByRole("button", { name: "Diff lens on" }),
    ).toBeVisible();

    await userEvent.click(
      canvas.getByRole("button", { name: "Ask Halo about this change" }),
    );
    await expect(
      canvas.getByText(/Halo · grounded in Map \+ Facet History/i),
    ).toBeVisible();

    await userEvent.click(canvas.getByRole("tab", { name: "Scatter" }));
    await expect(
      canvas.getByRole("img", { name: "Topic scatter map" }),
    ).toBeVisible();

    await userEvent.click(
      canvas.getByRole("button", { name: "V3 · Structural diff" }),
    );
    await expect(
      canvas.getByRole("tab", { name: "Diff overlay" }),
    ).toBeVisible();
  },
});
