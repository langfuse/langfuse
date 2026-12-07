import { type ComponentProps } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { staticTopicTraces } from "@/.storybook/fixtures/topic-story-traces";
import {
  timeDiffFacets,
  timeDiffRows,
} from "@/.storybook/fixtures/topic-time-diff";
import { TopicsTimeDiffWorkspace } from "./TopicsTimeDiffWorkspace";

const baseArgs: ComponentProps<typeof TopicsTimeDiffWorkspace> = {
  projectId: "storybook-topics",
  facets: timeDiffFacets,
  timeMachineLayout: "morph",
  useTraces: staticTopicTraces(timeDiffRows),
  peekView: {
    itemType: "TRACE",
    tableName: "topics-topic-traces",
    isV4: false,
    closePeek: fn(),
  },
};

const meta = preview.meta({
  component: TopicsTimeDiffWorkspace,
  render: (args) => (
    <div className="flex h-screen flex-col">
      <TopicsTimeDiffWorkspace {...args} />
    </div>
  ),
});

/** Option A: Time machine swaps the diff bar for the scrubber in place. */
export const MorphingBar = meta.story({
  name: "Option A: morphing bar",
  args: baseArgs,
});

/** Option B: the diff bar stays, and Time machine docks the scrubber below the results. */
export const DockedScrubber = meta.story({
  name: "Option B: docked scrubber",
  args: { ...baseArgs, timeMachineLayout: "dock" },
});

/** Option C: a "Show what changed" button in the facet row reveals the diff bar and indicators. */
export const FacetRowToggle = meta.story({
  name: "Option C: toggle in the facet row",
  args: { ...baseArgs, diffToggleInFacetRow: true, initialShowDiff: false },
});

export const MorphingBarTimeMachine = meta.story({
  name: "Option A: time machine",
  args: { ...baseArgs, initialTimeMachine: true },
});

export const DockedScrubberTimeMachine = meta.story({
  name: "Option B: time machine",
  args: { ...baseArgs, timeMachineLayout: "dock", initialTimeMachine: true },
});

export const Scatter = meta.story({
  args: { ...baseArgs, initialView: "scatter" },
});

export const ScatterDockedTimeMachine = meta.story({
  name: "Scatter with docked time machine",
  args: {
    ...baseArgs,
    initialView: "scatter",
    timeMachineLayout: "dock",
    initialTimeMachine: true,
  },
});

export const DiffHidden = meta.story({
  args: { ...baseArgs, initialShowDiff: false },
});

export const FiltersPopoversAndDiffToggle = meta.story({
  name: "(Test) Filters, popovers and the diff toggle",
  args: baseArgs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const newFilter = await canvas.findByRole("tab", { name: /New/ });
    await expect(newFilter).toHaveTextContent("3");
    await userEvent.click(newFilter);
    await expect(newFilter).toHaveAttribute("aria-selected", "true");

    // Disappeared lists both lost topics with their drop and when they went.
    await userEvent.hover(canvas.getByRole("button", { name: /Disappeared/ }));
    const disappeared = within(
      await body.findByRole("list", { name: "Disappeared topics" }),
    );
    // The card fades in, so wait until it shows.
    await waitFor(() =>
      expect(disappeared.getByText("Invoice copies")).toBeVisible(),
    );
    await expect(disappeared.getByText("24 → 0")).toBeVisible();
    await expect(
      disappeared.getByText("Gone on Dec 4 · last seen Dec 2"),
    ).toBeVisible();
    // Picking one jumps the time machine to its last run.
    await userEvent.click(disappeared.getByText("Promo code errors"));
    const slider = await canvas.findByRole("slider", {
      name: "Clustering run",
    });
    await expect(slider).toHaveAttribute("aria-valuetext", "Dec 2");
    await userEvent.click(
      canvas.getByRole("button", { name: "Back to compare" }),
    );

    // The selected topic's badge opens the baseline and volume across runs.
    await userEvent.click(await canvas.findByRole("tab", { name: /All/ }));
    await userEvent.click(
      await canvas.findByRole("button", {
        name: /^Payment retries, 69 traces/,
      }),
    );
    await userEvent.hover(
      await canvas.findByRole("button", { name: "Change since Nov 30: +176%" }),
    );
    const detail = within(await body.findByRole("dialog"));
    await waitFor(() =>
      expect(detail.getByText("25 on Nov 30 (+44)")).toBeVisible(),
    );
    await userEvent.click(
      detail.getByRole("button", { name: "Dec 4: 52 traces" }),
    );
    await expect(
      await canvas.findByRole("slider", { name: "Clustering run" }),
    ).toHaveAttribute("aria-valuetext", "Dec 4");
    await userEvent.click(
      canvas.getByRole("button", { name: "Back to compare" }),
    );

    // Hiding the diff removes the filters and the tile changes.
    await userEvent.click(
      await canvas.findByRole("button", { name: "Hide diff" }),
    );
    await expect(canvas.queryByRole("tab", { name: /New/ })).toBeNull();
    await expect(
      await canvas.findByRole("button", { name: "Payment retries, 69 traces" }),
    ).toBeVisible();
  },
});

export const TimeMachineScrubbing = meta.story({
  name: "(Test) Time machine scrubs runs and flags past maps",
  args: { ...baseArgs, timeMachineLayout: "dock" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Time machine" }),
    );
    const slider = await canvas.findByRole("slider", {
      name: "Clustering run",
    });
    await expect(slider).toHaveAttribute("aria-valuetext", "Dec 7");
    // The docked scrubber leaves the change filters usable.
    await expect(canvas.getByRole("tab", { name: /Growing/ })).toBeVisible();
    await expect(canvas.queryByText(/Past map/)).toBeNull();

    // The Dec 6 afternoon online run is where the sign-in loop first shows.
    await userEvent.click(canvas.getByRole("button", { name: "Previous run" }));
    await expect(slider).toHaveAttribute("aria-valuetext", "Dec 6, 16:00");
    await expect(
      await canvas.findByRole("button", {
        name: /^SSO sign-in loop, 9 traces/,
      }),
    ).toBeVisible();
    await expect(canvas.getByText("Past map · Dec 6, 16:00")).toBeVisible();

    await userEvent.click(canvas.getByRole("button", { name: "Previous run" }));
    await expect(slider).toHaveAttribute("aria-valuetext", "Dec 6");
    await waitFor(() =>
      expect(
        canvas.queryByRole("button", { name: /^SSO sign-in loop/ }),
      ).toBeNull(),
    );

    await userEvent.click(
      canvas.getByRole("button", { name: "Back to latest" }),
    );
    await expect(slider).toHaveAttribute("aria-valuetext", "Dec 7");
    await expect(canvas.queryByText(/Past map/)).toBeNull();
  },
});

export const DisappearedPinned = meta.story({
  name: "(Test) Clicking Disappeared pins the lost topics",
  args: baseArgs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const trigger = await canvas.findByRole("button", { name: /Disappeared/ });
    await userEvent.click(trigger);
    await expect(trigger).toHaveAttribute("aria-pressed", "true");
    const list = within(
      await body.findByRole("list", { name: "Disappeared topics" }),
    );
    await waitFor(() =>
      expect(list.getByText("Promo code errors")).toBeVisible(),
    );
    await expect(list.getByText("16 → 0")).toBeVisible();
  },
});

export const TopicChangePinned = meta.story({
  name: "(Test) Clicking the change badge pins its detail",
  args: baseArgs,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      await canvas.findByRole("button", {
        name: /^SSO sign-in loop, 47 traces/,
      }),
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: "Change since Nov 30: New" }),
    );
    const detail = within(await body.findByRole("dialog"));
    await waitFor(() =>
      expect(detail.getByText("Not in the Nov 30 run")).toBeVisible(),
    );
    await expect(
      detail.getByRole("group", { name: "Volume across runs" }),
    ).toBeVisible();
  },
});

export const ScatterSortedByGrowth = meta.story({
  name: "(Test) Scatter rows follow the growth sort",
  args: { ...baseArgs, initialView: "scatter" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    const rowNames = () =>
      within(canvas.getByRole("list", { name: "Topics" }))
        .getAllByRole("button")
        .map((row) => row.textContent ?? "");
    const position = (name: string) =>
      rowNames().findIndex((row) => row.startsWith(name));
    // By volume, the larger refund topic comes first.
    await waitFor(() =>
      expect(position("Refund status")).toBeLessThan(
        position("Payment retries"),
      ),
    );
    await userEvent.click(
      await canvas.findByRole("button", { name: "Sort: Volume" }),
    );
    await userEvent.click(
      await body.findByRole("menuitemcheckbox", { name: "Fastest growing" }),
    );
    await waitFor(() =>
      expect(position("Payment retries")).toBeLessThan(
        position("Refund status"),
      ),
    );
  },
});

export const FacetRowToggleReveals = meta.story({
  name: "(Test) Show what changed reveals the diff bar",
  args: { ...baseArgs, diffToggleInFacetRow: true, initialShowDiff: false },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByRole("toolbar", { name: "Compare runs" }),
    ).toBeNull();
    await expect(
      await canvas.findByRole("button", { name: "Payment retries, 69 traces" }),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: "Show what changed" }),
    );
    await expect(
      canvas.getByRole("toolbar", { name: "Compare runs" }),
    ).toBeVisible();
    await expect(
      await canvas.findByRole("button", {
        name: "Payment retries, 69 traces, +176%",
      }),
    ).toBeVisible();
  },
});
