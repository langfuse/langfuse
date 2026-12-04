import { useState, type ComponentProps } from "react";
import { expect, userEvent, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { TopicFacetForm } from "./TopicFacetForm";
import {
  EMPTY_FACET_DRAFT,
  facetDraftSettings,
  type FacetDraft,
} from "./topic-facet-draft";

const escalation: FacetDraft = {
  ...EMPTY_FACET_DRAFT,
  name: "Escalation risk",
  prompt: "Describe how likely the run needs a human, and why.",
  withLabels: true,
  labelsDescription: "How urgently a human should step in.",
  options: [
    {
      id: 1,
      value: "High",
      description: "A human must act now.",
      hidden: false,
      excluded: false,
    },
    { id: 2, value: "Medium", description: "", hidden: false, excluded: false },
    { id: 3, value: "Low", description: "", hidden: true, excluded: false },
  ],
};

function TopicFacetFormStory({
  initialDraft = EMPTY_FACET_DRAFT,
  ...props
}: Omit<ComponentProps<typeof TopicFacetForm>, "draft" | "onChange"> & {
  initialDraft?: FacetDraft;
}) {
  const [draft, setDraft] = useState(initialDraft);
  return (
    <div className="flex max-w-3xl flex-col gap-4 p-6">
      <TopicFacetForm {...props} draft={draft} onChange={setDraft} />
      <pre data-testid="settings" className="text-xs">
        {JSON.stringify(facetDraftSettings(draft))}
      </pre>
    </div>
  );
}

const meta = preview.meta({
  component: TopicFacetFormStory,
  parameters: { layout: "fullscreen" },
});

export const NewFacet = meta.story({
  name: "New facet",
  args: { editable: "all" },
});

export const WithLabels = meta.story({
  name: "With labels",
  args: { editable: "all", initialDraft: escalation },
});

export const BuiltIn = meta.story({
  name: "Built-in: only settings change",
  args: { editable: "settings", initialDraft: escalation, lockName: true },
});

export const LabelSettings = meta.story({
  name: "(Test) Labels must be unique, and settings follow the label rows",
  args: { editable: "all", initialDraft: escalation },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const second = canvas.getByRole("textbox", { name: "Label 2" });
    await userEvent.clear(second);
    await userEvent.type(second, "high");
    await expect(canvas.getByText("Labels must be unique.")).toBeVisible();
    await userEvent.clear(second);
    await userEvent.type(second, "Medium");

    await userEvent.click(canvas.getByRole("button", { name: "Advanced" }));
    await userEvent.click(
      canvas.getByRole("checkbox", { name: "Leave Low off the map" }),
    );
    await expect(canvas.getByTestId("settings")).toHaveTextContent(
      JSON.stringify({
        clustering: { mode: "per_label", excludedLabels: ["Low"] },
        display: { hiddenLabels: ["Low"] },
      }),
    );
  },
});
