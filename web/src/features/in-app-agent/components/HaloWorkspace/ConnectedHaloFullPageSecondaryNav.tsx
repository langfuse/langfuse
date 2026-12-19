"use client";

import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useInAppAiAgent } from "../InAppAiAgentProvider";
import { HaloSecondaryNav } from "./components/HaloSecondaryNav/HaloSecondaryNav";

type ConnectedHaloFullPageSecondaryNavProps = {
  onDeleteConversation: (conversation: { id: string; title: string }) => void;
};

export function ConnectedHaloFullPageSecondaryNav({
  onDeleteConversation,
}: ConnectedHaloFullPageSecondaryNavProps) {
  const { project } = useQueryProjectOrOrganization();
  const {
    conversations,
    isLoadingConversations,
    hasMoreConversations,
    isLoadingMoreConversations,
    activityByConversationId,
    selectedConversationId,
    isAiFeaturesOff,
    loadMoreConversations,
    selectConversation,
    openAssistant,
  } = useInAppAiAgent();

  const projectId = project?.id;
  const encodedProjectId = encodeURIComponent(projectId ?? "");
  const newChatHref = `/project/${encodedProjectId}/halo`;

  const navConversations = conversations.map((conversation) => ({
    id: conversation.id,
    title: conversation.title?.trim() || "Untitled conversation",
    href: `${newChatHref}/chats/${encodeURIComponent(conversation.id)}`,
    isActive: selectedConversationId === conversation.id,
    activityState: activityByConversationId.get(conversation.id)?.state,
  }));

  return (
    <HaloSecondaryNav
      chatsSection={
        projectId
          ? {
              newChatHref,
              isAiFeaturesOff,
              isLoading: isLoadingConversations,
              conversations: navConversations,
              hasMore: hasMoreConversations,
              isLoadingMore: isLoadingMoreConversations,
              onLoadMore: loadMoreConversations,
              onDeleteConversation,
              onEnableAiFeatures: () => openAssistant("sidebar"),
              onSelectNewChat: () => {
                selectConversation(null);
              },
              onSelectConversation: (conversationId) => {
                selectConversation(conversationId);
              },
            }
          : null
      }
      reportsSection={null}
      automationsSection={null}
    />
  );
}
