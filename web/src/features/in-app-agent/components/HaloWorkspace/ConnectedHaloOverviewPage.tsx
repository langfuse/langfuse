"use client";

import { useEffect, useEffectEvent, useMemo } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";

import Page from "@/src/components/layouts/Page";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { Button } from "@/src/components/design-system/Button/Button";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useEntitlements } from "@/src/features/entitlements/hooks";
import { useInternalFeaturesEnabled } from "@/src/features/feature-flags/hooks/useInternalFeaturesEnabled";
import { getHaloSectionAccess } from "../../fns/getHaloSectionAccess";
import { ControlledInAppAgentWindow } from "../ControlledInAppAgentWindow";
import { InAppAgentInternalSessionMenu } from "../InAppAgentInternalSessionMenu";
import { useInAppAiAgent } from "../InAppAiAgentProvider";

export function ConnectedHaloOverviewPage() {
  const router = useRouter();
  const { data: session, status } = useSession();
  const { project, organization } = useQueryProjectOrOrganization();
  const entitlements = useEntitlements();
  const internalFeaturesEnabled = useInternalFeaturesEnabled();
  const {
    isSelectedConversationNotFound,
    isSelectedConversationPersisted,
    selectedConversationId,
    isAiFeaturesOff,
    deleteConversation,
    openAssistant,
    setOpen,
    setLayoutMode,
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

  const sectionFallbackHref =
    projectId &&
    access.canViewHaloSection &&
    !access.canViewChat &&
    access.defaultPathname &&
    access.defaultPathname !== "/project/[projectId]/halo"
      ? access.defaultPathname.replace(
          "[projectId]",
          encodeURIComponent(projectId),
        )
      : null;
  // Without the Halo section, chat lives in the docked panel only. A link to
  // this page (for example one an MCP client was given) then opens the panel
  // maximized on the project's home page, on the conversation the link names:
  // the provider stores the route's conversation as the selected one.
  const opensChatInPanel = !access.canViewHaloSection && access.canViewChat;
  const fallbackHref =
    sectionFallbackHref ??
    (projectId && opensChatInPanel
      ? `/project/${encodeURIComponent(projectId)}`
      : null);
  const openChatPanel = useEffectEvent(() => {
    setOpen(true);
  });
  const maximizeChatPanel = useEffectEvent(() => {
    setLayoutMode("full");
  });

  useEffect(() => {
    if (status === "loading" || !fallbackHref) {
      return;
    }
    if (!opensChatInPanel) {
      router.replace(fallbackHref);
      return;
    }
    openChatPanel();
    // Every navigation leaves the full layout, so maximize after it.
    router
      .replace(fallbackHref)
      .then((navigated) => {
        if (navigated) {
          maximizeChatPanel();
        }
      })
      .catch(() => undefined);
  }, [fallbackHref, opensChatInPanel, router, status]);

  if (status === "loading" || !projectId || fallbackHref) {
    return <RouteParamsPendingFallback />;
  }

  if (!access.canViewHaloSection) {
    return (
      <Page headerProps={{ title: "Halo" }}>
        <div className="text-muted-foreground p-6 text-sm">
          Halo is unavailable for this project.
        </div>
      </Page>
    );
  }

  const encodedProjectId = encodeURIComponent(projectId);
  const newChatHref = `/project/${encodedProjectId}/halo`;

  const renderContent = (
    onDeleteConversation: (conversation: { id: string; title: string }) => void,
  ) => {
    if (isAiFeaturesOff) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="max-w-sm space-y-1.5">
            <h2 className="text-foreground text-base font-bold">
              AI features are turned off
            </h2>
            <p className="text-muted-foreground text-sm">
              Enable AI features for this organization to start chatting with
              Halo.
            </p>
          </div>
          <Button
            variant="primary"
            text="Enable AI features"
            onClick={() => openAssistant("sidebar")}
          />
        </div>
      );
    }

    if (isSelectedConversationNotFound) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="max-w-sm space-y-1.5">
            <h2 className="text-foreground text-base font-bold">
              Chat not found
            </h2>
            <p className="text-muted-foreground text-sm">
              This conversation may have been deleted or belongs to a different
              project.
            </p>
          </div>
          <Button
            variant="primary"
            text="Start a new chat"
            href={newChatHref}
          />
        </div>
      );
    }

    return (
      <>
        {internalFeaturesEnabled &&
        selectedConversationId &&
        isSelectedConversationPersisted ? (
          <PageHeaderControlsPortal>
            <InAppAgentInternalSessionMenu
              projectId={projectId}
              conversationId={selectedConversationId}
            />
          </PageHeaderControlsPortal>
        ) : null}
        <ControlledInAppAgentWindow
          isExpanded
          showHeader={false}
          showCloseButton={false}
          showLayoutToggle={false}
          showConversationHistory={false}
          showNewConversationButton={false}
          onDeleteConversation={(conversation) => {
            onDeleteConversation({
              id: conversation.id,
              title: conversation.title?.trim() || "Untitled conversation",
            });
          }}
          onExpandedChange={() => undefined}
        />
      </>
    );
  };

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
        <Page headerProps={{ title: "Halo", hideTitleRow: true }}>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
            {renderContent(openDialog)}
          </div>
        </Page>
      )}
    </ConfirmationDialogController>
  );
}
