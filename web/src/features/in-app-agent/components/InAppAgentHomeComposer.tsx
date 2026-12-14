"use client";

import { InAppAgentHomeComposerView } from "@/src/features/in-app-agent/components/InAppAgentHomeComposerView";
import {
  useFillInlineAskFromStarter,
  useInAppAgentInlineAskField,
} from "@/src/features/in-app-agent/components/InAppAgentInlineAskProvider";

/** Home's entry to Halo: asking here opens the conversation in full page. */
export function InAppAgentHomeComposer() {
  const { request, setRequest, ask, fieldRef } = useInAppAgentInlineAskField();
  const fillFromStarter = useFillInlineAskFromStarter();

  return (
    <InAppAgentHomeComposerView
      request={request}
      onRequestChange={setRequest}
      onAsk={ask}
      askInputRef={fieldRef}
      onStarterPick={(starter, { context, position }) => {
        fillFromStarter(starter, {
          entryPoint: "home_composer",
          quickActionCategory: context,
          position,
        });
      }}
    />
  );
}
