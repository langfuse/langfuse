"use client";

import { InAppAgentHomeComposerView } from "@/src/features/in-app-agent/components/InAppAgentHomeComposerView";
import { useInAppAiAgent } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

const RECENT_CHATS_SHOWN = 3;

/** Home's entry to Halo: asking here opens the conversation in full page. */
export function InAppAgentHomeComposer({
  request,
  onRequestChange,
}: {
  request: string;
  onRequestChange: (request: string) => void;
}) {
  const {
    conversations,
    isLoadingConversations,
    setHomeAskInput,
    openAssistant,
    selectConversation,
    submit,
  } = useInAppAiAgent();
  const capture = usePostHogClientCapture();

  const startConversation = () => {
    const question = request.trim();
    if (!question) {
      return;
    }

    const ask = () => {
      onRequestChange("");
      // `submit` reports its own failures in the conversation.
      submit(question, {
        newConversation: true,
        entryPoint: "home_composer",
      }).catch(() => undefined);
    };

    // With AI features off the question stays in the box and is asked once
    // they are turned on from the dialog.
    if (openAssistant("home_composer", { afterEnable: ask })) {
      ask();
    }
  };

  return (
    <InAppAgentHomeComposerView
      request={request}
      onRequestChange={onRequestChange}
      onAsk={startConversation}
      askInputRef={setHomeAskInput}
      onStarterPicked={({ starterId, context, position }) => {
        capture("in_app_agent:quick_action_started", {
          quickActionKey: starterId,
          quickActionCategory: context,
          position,
          entryPoint: "home_composer",
        });
      }}
      recentChats={conversations
        .slice(0, RECENT_CHATS_SHOWN)
        .map((conversation) => ({
          id: conversation.id,
          title: conversation.title?.trim() || "Untitled conversation",
        }))}
      isLoadingRecentChats={isLoadingConversations}
      onOpenChat={(chatId) => {
        if (openAssistant("home_continue")) {
          selectConversation(chatId);
        }
      }}
    />
  );
}
