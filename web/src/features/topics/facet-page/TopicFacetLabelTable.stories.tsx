import { useState } from "react";
import { expect, userEvent, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { TopicFacetLabelTable } from "./TopicFacetLabelTable";
import { type TopicLabelColor } from "@langfuse/shared/topics";
import { EMPTY_FACET_DRAFT, type LabelOptionDraft } from "./topic-facet-draft";

const labels = (...rows: [value: string, color?: TopicLabelColor][]) =>
  rows.map(([value, color], index): LabelOptionDraft => ({
    id: index + 1,
    value,
    description: "",
    hidden: false,
    color,
  }));

const meta = preview.meta({
  component: TopicFacetLabelTable,
  args: {
    definitionLocked: false,
    configLocked: false,
    error: null,
    onOptionsChange: () => undefined,
  },
  render: function Render(args) {
    const [options, setOptions] = useState(args.draft.options);
    return (
      <div className="max-w-2xl p-6">
        <TopicFacetLabelTable
          {...args}
          draft={{ ...args.draft, options }}
          onOptionsChange={setOptions}
        />
      </div>
    );
  },
  parameters: { layout: "fullscreen" },
});

export const Custom = meta.story({
  name: "Custom: no color picked",
  args: {
    draft: {
      ...EMPTY_FACET_DRAFT,
      withLabels: true,
      options: labels(["Billing"], ["Login"], ["Shipping"], ["Other"]),
    },
  },
});

export const Sentiment = meta.story({
  args: {
    definitionLocked: true,
    draft: {
      ...EMPTY_FACET_DRAFT,
      withLabels: true,
      options: labels(
        ["Negative", "pink"],
        ["Positive", "green"],
        ["Neutral", "blue"],
      ),
    },
  },
});

export const Outcome = meta.story({
  args: {
    definitionLocked: true,
    draft: {
      ...EMPTY_FACET_DRAFT,
      withLabels: true,
      options: labels(
        ["Not supported", "violet"],
        ["Partial", "amber"],
        ["Needs input", "blue"],
        ["Unconfirmed", "teal"],
        ["Completed", "green"],
        ["Not completed", "pink"],
      ),
    },
  },
});

export const PicksColor = meta.story({
  name: "(Test) Picks a color, then resets to automatic",
  args: Custom.input.args,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(
      canvas.getByRole("button", { name: "Pick a color for Login" }),
    );
    await userEvent.click(await body.findByRole("menuitem", { name: "Pink" }));
    const picked = canvas.getByRole("button", { name: "Color of Login: pink" });
    await expect(picked).toBeVisible();
    // The eye stays independent of the color.
    await expect(
      canvas.getByRole("button", { name: "Collapse Login by default" }),
    ).toBeVisible();

    await userEvent.click(picked);
    await userEvent.click(
      await body.findByRole("menuitem", { name: "Automatic" }),
    );
    await expect(
      canvas.getByRole("button", { name: "Pick a color for Login" }),
    ).toBeVisible();
  },
});
