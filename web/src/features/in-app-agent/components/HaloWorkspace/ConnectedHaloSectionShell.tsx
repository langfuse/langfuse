"use client";

import { useMemo, type ReactNode } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";

import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { useEntitlements } from "@/src/features/entitlements/hooks";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { api } from "@/src/utils/api";
import { getHaloSectionAccess } from "../../fns/getHaloSectionAccess";
import {
  getHaloSectionRoute,
  type HaloSectionRoute,
} from "../../fns/getHaloSectionRoute";
import { useInAppAiAgent } from "../InAppAiAgentProvider";
import { HaloSectionShell } from "./HaloSectionShell";
import { HaloSecondaryNav } from "./components/HaloSecondaryNav/HaloSecondaryNav";

const MAX_RECENT_REPORTS = 5;

function ConnectedHaloSectionShellInner({
  sectionRoute,
  children,
}: {
  sectionRoute: HaloSectionRoute;
  children: ReactNode;
}) {
  const router = useRouter();
  const { data: session, status } = useSession();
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
    deleteConversation,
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

  if (status === "loading" || !projectId || !access.canViewHaloSection) {
    return children;
  }

  const isHaloChatRoute = sectionRoute === "chat";
  const isReportsIndexRoute = sectionRoute === "reports";
  const activeReportId =
    sectionRoute === "report-detail" &&
    typeof router.query.reportId === "string"
      ? router.query.reportId
      : null;
  const isAutomationsRoute = sectionRoute === "automations";

  const encodedProjectId = encodeURIComponent(projectId);
  const newChatHref = `/project/${encodedProjectId}/halo`;
  const reportsHref = `/project/${encodedProjectId}/reports`;
  const automationsHref = `/project/${encodedProjectId}/halo/automations`;

  const recentReports = (reportsQuery.data ?? [])
    .slice(0, MAX_RECENT_REPORTS)
    .map((report) => ({
      id: report.id,
      title: report.title,
      href: `${reportsHref}/${encodeURIComponent(report.id)}`,
      isActive: activeReportId === report.id,
    }));

  const navConversations = conversations.map((conversation) => ({
    id: conversation.id,
    title: conversation.title?.trim() || "Untitled conversation",
    href: `${newChatHref}/chats/${encodeURIComponent(conversation.id)}`,
    isActive: isHaloChatRoute && selectedConversationId === conversation.id,
    activityState: activityByConversationId.get(conversation.id)?.state,
  }));

  const hasVisibleSecondaryNav =
    access.canViewChat ||
    (access.canViewReports &&
      !reportsQuery.isLoading &&
      recentReports.length > 0) ||
    access.canViewAutomations;

  return (
    <ConfirmationDialogController<{ id: string; title: string }>
      noCapture
      title="Delete chat?"
      text={(conversation) =>
        `This permanently deletes "${conversation.title}" and its messages.`
      }
      confirmLabel="Delete chat"
      variant="destructive"
      onConfirm={async (conversation) => {
        await deleteConversation(conversation.id);
      }}
    >
      {({ openDialog }) => (
        <HaloSectionShell
          hasSidebar={hasVisibleSecondaryNav}
          renderSidebar={({ onNavigate }) => (
            <HaloSecondaryNav
              chatsSection={
                access.canViewChat
                  ? {
                      newChatHref,
                      isAiFeaturesOff,
                      isLoading: isLoadingConversations,
                      conversations: navConversations,
                      hasMore: hasMoreConversations,
                      isLoadingMore: isLoadingMoreConversations,
                      onLoadMore: loadMoreConversations,
                      onDeleteConversation: openDialog,
                      onEnableAiFeatures: () => openAssistant("sidebar"),
                    }
                  : null
              }
              reportsSection={
                access.canViewReports
                  ? {
                      reports: recentReports,
                      viewAllHref: reportsHref,
                      isViewAllActive: isReportsIndexRoute,
                      isLoading: reportsQuery.isLoading,
                    }
                  : null
              }
              automationsSection={
                access.canViewAutomations
                  ? {
                      href: automationsHref,
                      isActive: isAutomationsRoute,
                    }
                  : null
              }
              onNavigate={onNavigate}
            />
          )}
        >
          {children}
        </HaloSectionShell>
      )}
    </ConfirmationDialogController>
  );
}

export function ConnectedHaloSectionShell({
  children,
}: {
  children: ReactNode;
}) {
  const router = useRouter();
  const sectionRoute = getHaloSectionRoute(router?.pathname ?? "");

  if (!sectionRoute) {
    return children;
  }

  return (
    <ConnectedHaloSectionShellInner sectionRoute={sectionRoute}>
      {children}
    </ConnectedHaloSectionShellInner>
  );
}
