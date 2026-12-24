import { type ComponentProps } from "react";

import { InAppAgentHaloComposer } from "@/src/features/in-app-agent/components/InAppAgentHaloComposer";

const getWidgetCreationPrompt = (request: string) =>
  `Create a dashboard widget for this request and add it to the current dashboard:\n\n${request}\n\nChoose an appropriate data view, metrics, dimensions, filters, and chart type. Briefly explain the plan, then create the widget.`;

export function InAppAgentWidgetComposer(
  props: Pick<
    ComponentProps<typeof InAppAgentHaloComposer>,
    "halo" | "onSubmitted"
  >,
) {
  return (
    <InAppAgentHaloComposer
      {...props}
      label="Describe the widget you want"
      placeholder="Ask Halo to create a chart, e.g. p95 latency by model over the last 7 days"
      submitLabel="Add with Langfuse Halo"
      source="dashboard_widget"
      entryPoint="add-widget-modal"
      buildPrompt={getWidgetCreationPrompt}
    />
  );
}
