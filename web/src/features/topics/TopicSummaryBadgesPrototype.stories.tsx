import { expect, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../.storybook/preview";
import { TopicSummaryBadgesPrototype } from "@/.storybook/prototypes/topics-badges/TopicSummaryBadgesPrototype";

const meta = preview.meta({
  component: TopicSummaryBadgesPrototype,
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
  },
});

/** Every badgeable non-summary status grouped by origin (model-decided vs. Langfuse system) alongside categorical facet labels. */
export const StatusBadgeCatalog = meta.story({
  args: { mode: "catalog" },
});

/** Interactive comparison of Option A (dedicated column), Option B (inline leading), and Option C (stacked header) across all label-length datasets. */
export const AlignmentComparison = meta.story({
  args: {
    mode: "comparison",
    initialDataset: "mixed-custom",
    initialDensity: "compact",
  },
});

/** Unlabeled complete rows stay badge-free; non-complete states with real prose render both badge and summary; sentinel-only rows render only the badge. */
export const NonCompleteWithSummary = meta.story({
  args: {
    mode: "dataset",
    dataset: "non-complete-with-summary",
    options: ["column", "inline"],
    initialDensity: "wrapped",
  },
});

/** Short uniform Sentiment v2 labels (Negative, Positive, Mixed, Neutral) alongside status badges. */
export const WideTableShortLabels = meta.story({
  args: {
    mode: "dataset",
    dataset: "short-sentiment",
    options: ["column", "inline"],
    initialDensity: "compact",
  },
});

/** Medium multi-word Outcome v2 labels (Completed, Partial, Needs input, Not supported, Unconfirmed, Not completed) alongside status badges. */
export const WideTableMediumLabels = meta.story({
  args: {
    mode: "dataset",
    dataset: "medium-outcome",
    options: ["column", "inline"],
    initialDensity: "compact",
  },
});

/** Very short (P0, SDK) and very long custom labels mixed with status badges and an unlabeled complete row across all three table alignment options. */
export const WideTableMixedCustomLabels = meta.story({
  args: {
    mode: "dataset",
    dataset: "mixed-custom",
    options: ["column", "inline", "stacked"],
    initialDensity: "compact",
  },
});

/** Constrained-width views: Scatter side drawer (520px), Mobile trace list (375px), and Trace Details hover card (460px). */
export const NarrowSurfaces = meta.story({
  args: { mode: "narrow-surfaces" },
});

export const TestHoverTooltipsDistinguishOrigin = meta.story({
  name: "(Test) Hover tooltips distinguish model decisions from Langfuse system states",
  args: {
    mode: "dataset",
    dataset: "non-complete-with-summary",
    options: ["inline"],
    initialDensity: "wrapped",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    // Non-complete row with real prose shows BOTH badge and summary text.
    await expect(
      canvas.getByText(
        "Automated nightly sync completed cleanly; no user-facing error or broken step occurred.",
      ),
    ).toBeVisible();
    // Sentinel-only row must NOT render fake fallback summary text.
    await expect(
      canvas.queryByText("No applicable summary."),
    ).not.toBeInTheDocument();

    // Hovering a model-decided badge shows concise copy + "Model decision" pill without raw internal footers.
    const notApplicableBadge = canvas.getAllByText("Not applicable")[0]!;
    await userEvent.hover(notApplicableBadge);
    await waitFor(() => {
      const tooltip = body.getByRole("tooltip");
      expect(tooltip).toHaveTextContent("Model decision");
      expect(tooltip).toHaveTextContent(
        "Model found nothing applicable for this facet.",
      );
      expect(tooltip).not.toHaveTextContent("status:");
    });
    await userEvent.unhover(notApplicableBadge);
    await waitFor(() => {
      expect(body.queryByRole("tooltip")).not.toBeInTheDocument();
    });

    // Hovering a Langfuse-enforced badge shows concise copy + "Langfuse system" pill.
    const tooLargeBadge = canvas.getByText("Input too large");
    await userEvent.hover(tooLargeBadge);
    await waitFor(() => {
      const tooltip = body.getByRole("tooltip");
      expect(tooltip).toHaveTextContent("Langfuse system");
      expect(tooltip).toHaveTextContent(
        "Trace exceeded the 800k-char limit. Skipped (unbilled).",
      );
      expect(tooltip).not.toHaveTextContent("status:");
    });
  },
});

export const TestTruncatedCustomLabelTooltip = meta.story({
  name: "(Test) Truncated long custom label reveals full text on hover",
  args: {
    mode: "dataset",
    dataset: "mixed-custom",
    options: ["column"],
    initialDensity: "compact",
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);

    const longLabel = "Customer Requested Refund After Escalation";
    const labelEl = canvas.getByText(longLabel);
    // Suppresses native browser title tooltip so only the design-system tooltip appears.
    await expect(labelEl).toHaveAttribute("title", "");

    await userEvent.hover(labelEl);
    await waitFor(() => {
      const tooltip = body.getByRole("tooltip");
      expect(tooltip).toHaveTextContent(longLabel);
      expect(tooltip).toHaveTextContent("Category label");
    });
  },
});
