import { useState, type ComponentProps } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import preview from "../../../../.storybook/preview";
import { InAppAgentTopicFacetImproveButton } from "@/src/features/in-app-agent/components/InAppAgentTopicFacetImproveButton";
import { TopicFacetForm } from "./TopicFacetForm";
import {
  EMPTY_FACET_DRAFT,
  labelTableError,
  type FacetDraft,
} from "./topic-facet-draft";

const escalation: FacetDraft = {
  ...EMPTY_FACET_DRAFT,
  name: "Escalation risk",
  prompt: "Describe whether and why the user needed a human, as a pattern.",
  withLabels: true,
  labelsDescription: "Judge by how the conversation ends.",
  options: [
    { id: 1, value: "High", description: "Asks for a human.", hidden: false },
    { id: 2, value: "Medium", description: "", hidden: false },
    { id: 3, value: "Low", description: "No sign of friction.", hidden: false },
  ],
};

const facets = [
  { id: "intent", name: "Intent", kind: "Built-in, summary only" },
  { id: "sentiment", name: "Sentiment", kind: "Built-in, summary and labels" },
];

function TopicFacetFormStory({
  initialDraft = EMPTY_FACET_DRAFT,
  ...props
}: Omit<
  ComponentProps<typeof TopicFacetForm>,
  "draft" | "onChange" | "labelError" | "nameError"
> & {
  initialDraft?: FacetDraft;
}) {
  const [draft, setDraft] = useState(initialDraft);
  return (
    <div className="max-w-2xl p-6">
      <TopicFacetForm
        {...props}
        draft={draft}
        onChange={setDraft}
        labelError={labelTableError(draft)}
        nameError={null}
      />
    </div>
  );
}

const meta = preview.meta({
  component: TopicFacetFormStory,
  parameters: { layout: "fullscreen" },
});

export const NewFacet = meta.story({
  name: "New facet",
  args: {
    editable: "all",
    isNew: true,
    halo: {
      status: "ready",
      openAssistant: fn(() => true),
      submit: fn(async () => true),
    },
    copyFrom: { facets, copiedFrom: null, onPick: () => undefined },
  },
});

export const NewFacetAiFeaturesOff = meta.story({
  name: "New facet: AI features off",
  args: {
    editable: "all",
    isNew: true,
    halo: { status: "aiFeaturesOff", organizationId: "org-1" },
    copyFrom: { facets, copiedFrom: null, onPick: () => undefined },
  },
});

export const WithLabels = meta.story({
  name: "With labels",
  args: {
    editable: "all",
    isNew: true,
    initialDraft: escalation,
  },
});

export const ExistingFacetWithHalo = meta.story({
  name: "Existing facet: improve with Halo",
  args: {
    editable: "all",
    isNew: false,
    initialDraft: escalation,
    instructionsAction: (
      <InAppAgentTopicFacetImproveButton
        halo={{
          status: "ready",
          openAssistant: fn(() => true),
          submit: fn(async () => true),
        }}
        facet={{ id: "facet-1", name: "Escalation risk", version: 3 }}
      />
    ),
  },
});

export const BuiltIn = meta.story({
  name: "Built-in: only label display changes",
  args: {
    editable: "config",
    isNew: false,
    initialDraft: escalation,
  },
});

export const LabelTable = meta.story({
  name: "(Test) Labels must be unique, and the eye collapses a label by default",
  args: {
    editable: "all",
    isNew: true,
    initialDraft: escalation,
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const second = canvas.getByRole("textbox", { name: "Label 2" });
    await userEvent.clear(second);
    await userEvent.type(second, "high");
    await expect(canvas.getByText("Label names must be unique.")).toBeVisible();
    await userEvent.clear(second);
    await userEvent.type(second, "Medium");

    await userEvent.click(
      canvas.getByRole("button", { name: "Collapse Low by default" }),
    );
    await expect(canvas.getByText(/Collapsed: Low\./)).toBeVisible();
  },
});
