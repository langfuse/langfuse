import { type ComponentProps } from "react";

import { InAppAgentPromptComposer } from "@/src/features/in-app-agent/components/InAppAgentPromptComposer";

const getDashboardCreationPrompt = (request: string) =>
  `Create a new dashboard for this request:\n\n${request}\n\nCreate several widgets that answer it, choosing an appropriate data view, metrics, dimensions, filters, and chart type for each, then create the dashboard with those widgets placed on it. Briefly explain the plan first, and link the dashboard once it exists.`;

export function InAppAgentDashboardComposer(
  props: Pick<
    ComponentProps<typeof InAppAgentPromptComposer>,
    "disabled" | "onSubmitted" | "openAssistant" | "submit"
  >,
) {
  return (
    <InAppAgentPromptComposer
      {...props}
      label="Describe the dashboard you want"
      placeholder="Describe the dashboard you want…"
      submitLabel="Create with Langfuse Halo"
      source="new_dashboard"
      entryPoint="new-dashboard-modal"
      buildPrompt={getDashboardCreationPrompt}
    />
  );
}
