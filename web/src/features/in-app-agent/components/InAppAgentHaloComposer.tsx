import { type ComponentProps } from "react";

import { InAppAgentAiFeaturesOffComposer } from "@/src/features/in-app-agent/components/InAppAgentAiFeaturesOffComposer";
import { InAppAgentPromptComposer } from "@/src/features/in-app-agent/components/InAppAgentPromptComposer";
import { type HaloComposerState } from "@/src/features/in-app-agent/lib/useHaloComposer";

/** A Halo prompt field for a create flow; shown disabled while org AI Features is off. */
export function InAppAgentHaloComposer({
  halo,
  ...props
}: { halo: HaloComposerState } & Omit<
  ComponentProps<typeof InAppAgentPromptComposer>,
  "openAssistant" | "submit"
>) {
  if (halo.status === "aiFeaturesOff") {
    return (
      <InAppAgentAiFeaturesOffComposer
        label={props.label}
        submitLabel={props.submitLabel}
        organizationId={halo.organizationId}
        entryPoint={props.source}
      />
    );
  }
  return (
    <InAppAgentPromptComposer
      {...props}
      openAssistant={halo.openAssistant}
      submit={halo.submit}
    />
  );
}
