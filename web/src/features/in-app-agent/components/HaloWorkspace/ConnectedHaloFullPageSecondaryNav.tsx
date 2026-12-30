"use client";

import { useMemo } from "react";
import { useSession } from "next-auth/react";

import { useEntitlements } from "@/src/features/entitlements/hooks";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { api } from "@/src/utils/api";
import { getHaloSectionAccess } from "../../fns/getHaloSectionAccess";
import { useInAppAiAgent } from "../InAppAiAgentProvider";
import { HaloSecondaryNav } from "./components/HaloSecondaryNav/HaloSecondaryNav";

const MAX_RECENT_REPORTS = 5;

type ConnectedHaloFullPageSecondaryNavProps = {
  onDeleteConversation: (conversation: { id: string; title: string }) => void;
};

export function ConnectedHaloFullPageSecondaryNav({
  onDeleteConversation,
}: ConnectedHaloFullPageSecondaryNavProps) {
  const { data: session } = useSession();
  const { project, organization } = useQueryProjectOrOrganization();
  const entitlements = useEntitlements();
  const internalFeaturesEnabled = useInternalFeaturesEnabled();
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

  const access = useMemo(
    () =>
      getHaloSectionAccess({
        session,
        projectId,
        hasOrganization: Boolean(organization),
        entitlements,
        internalFeaturesEnabled,
      }),
    [entitlements, internalFeaturesEnabled, organization, projectId, session],
  );

  const reportsQuery = api.reports.list.useQuery(
    { projectId: projectId ?? "" },
    {
      enabled: Boolean(projectId) && access.canViewReports,
      meta: { silentAllErrors: true },
    },
  );

  const encodedProjectId = encodeURIComponent(projectId ?? "");
  const newChatHref = `/project/${encodedProjectId}/halo`;
  const reportsHref = `/project/${encodedProjectId}/reports`;
  const automationsHref = `/project/${encodedProjectId}/halo/automations`;

  const recentReports = (reportsQuery.data ?? [])
    .slice(0, MAX_RECENT_REPORTS)
    .map((report) => ({
      id: report.id,
      title: report.title,
      href: `${reportsHref}/${encodeURIComponent(report.id)}`,
      isActive: false,
    }));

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
      reportsSection={
        projectId && access.canViewReports
          ? {
              reports: recentReports,
              viewAllHref: reportsHref,
              isViewAllActive: false,
              isLoading: reportsQuery.isLoading,
            }
          : null
      }
      automationsSection={
        projectId && access.canViewAutomations
          ? {
              href: automationsHref,
              isActive: false,
            }
          : null
      }
    />
  );
}
