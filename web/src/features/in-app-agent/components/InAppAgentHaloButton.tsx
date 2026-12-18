import { useState } from "react";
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
  const [starting, setStarting] = useState(false);
  const button = (
    <Button
      text={text}
      icon={HaloMark}
      variant="ghost"
      size="sm"
      disabled={halo.status === "aiFeaturesOff"}
      loading={starting}
      onClick={async () => {
        if (
          starting ||
          halo.status !== "ready" ||
          !halo.openAssistant(source)
        ) {
          return;
        }
        setStarting(true);
        try {
          await halo.submit(prompt, { newConversation: true, entryPoint });
        } finally {
          setStarting(false);
        }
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
