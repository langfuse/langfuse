import { HaloMark } from "@langfuse/icons/brand";

import { Button } from "@/src/components/design-system/Button/Button";
import { AiFeaturesOffHint } from "@/src/features/ai-features/components/AiFeaturesOffHint";
import { type InAppAgentEntryPoint } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { type HaloComposerState } from "@/src/features/in-app-agent/lib/useHaloComposer";
import { type InAppAgentSubmitOptions } from "@/src/features/in-app-agent/quickActions";

/** Starts a fresh Halo conversation with a fixed prompt; shown disabled while org AI Features is off. */
export function InAppAgentHaloButton({
  halo,
  text,
  source,
  entryPoint,
  prompt,
}: {
  halo: HaloComposerState;
  text: string;
  source: InAppAgentEntryPoint;
  entryPoint: NonNullable<InAppAgentSubmitOptions["entryPoint"]>;
  prompt: string;
}) {
  const button = (
    <Button
      text={text}
      icon={HaloMark}
      variant="ghost"
      size="sm"
      disabled={halo.status === "aiFeaturesOff"}
      onClick={async () => {
        if (halo.status !== "ready" || !halo.openAssistant(source)) {
          return;
        }
        await halo.submit(prompt, { newConversation: true, entryPoint });
      }}
    />
  );
  if (halo.status === "aiFeaturesOff") {
    return (
      <AiFeaturesOffHint
        organizationId={halo.organizationId}
        entryPoint={source}
        label={text}
      >
        {button}
      </AiFeaturesOffHint>
    );
  }
  return button;
}
