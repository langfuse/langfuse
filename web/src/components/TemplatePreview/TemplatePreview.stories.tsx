import { Split } from "@langfuse/icons";

import preview from "../../../.storybook/preview";
import { TemplatePreview } from "./TemplatePreview";

const meta = preview.meta({
  component: TemplatePreview,
});

export const Default = meta.story({
  args: {
    hue: "violet",
    hoverLabel: "Use template",
    children: <TemplatePreview.Chip label="topic" value="billing" />,
  },
});

export const WithLongValue = meta.story({
  args: {
    hue: "blue",
    hoverLabel: "Use template",
    children: (
      <TemplatePreview.Chip
        label="context_precision_for_retrieved_documents"
        value="0.8125 across the twelve retrieved passages in the sample"
      />
    ),
  },
});

export const WithOverflowCount = meta.story({
  args: {
    hue: "violet",
    hoverLabel: "Use template",
    children: (
      <>
        <TemplatePreview.Chip label="user_correct_agent" value="0.81" />
        <TemplatePreview.OverflowCount count={6} />
      </>
    ),
  },
});

export const VariantMatrix = meta.story({
  parameters: {
    controls: {
      disable: true,
    },
  },
  render: () => (
    <div className="flex flex-col gap-2">
      <TemplatePreview hue="blue" hoverLabel="Use template">
        <TemplatePreview.Chip label="quality_criterion" value="True" />
      </TemplatePreview>
      <TemplatePreview hue="violet" hoverLabel="Use template">
        <TemplatePreview.Chip label="topic" value="billing" />
      </TemplatePreview>
      <TemplatePreview hue="orange" hoverLabel="Use template">
        <TemplatePreview.Chip label="exact_match" value="1" />
      </TemplatePreview>
      <TemplatePreview hue="neutral" hoverLabel="Configure">
        <Split size="xl" aria-hidden />
      </TemplatePreview>
      <TemplatePreview hue="none" hoverLabel="Use template">
        <TemplatePreview.Chip label="tone" value="formal" />
      </TemplatePreview>
    </div>
  ),
});
