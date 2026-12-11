"use client";

import { InAppAgentHomeComposerView } from "@/src/features/in-app-agent/components/InAppAgentHomeComposerView";
import {
  useFillInlineAskFromStarter,
  useInAppAgentInlineAskField,
} from "@/src/features/in-app-agent/components/InAppAgentInlineAskProvider";
import { useInAppAiAgent } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";

const RECENT_CHATS_SHOWN = 3;

/** Home's entry to Halo: asking here opens the conversation in full page. */
export function InAppAgentHomeComposer() {
  const {
    conversations,
    isLoadingConversations,
    openAssistant,
    selectConversation,
  } = useInAppAiAgent();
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
