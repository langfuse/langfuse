"use client";

import { useMemo } from "react";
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

export function ConnectedHaloWorkspace() {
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

  if (status === "loading" || !projectId) {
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
  const reportsHref = `/project/${encodedProjectId}/reports`;
  const automationsHref = `/project/${encodedProjectId}/halo/automations`;

  const renderContent = (
    onDeleteConversation: (conversation: { id: string; title: string }) => void,
  ) => {
    if (!access.canViewChat) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="max-w-sm space-y-1.5">
            <h2 className="text-foreground text-base font-bold">
              Halo chat is unavailable
            </h2>
            <p className="text-muted-foreground text-sm">
              Use the navigation on the left to open Reports or Halo
              automations.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            {access.canViewReports ? (
              <Button
                variant="outline"
                text="View all reports"
                href={reportsHref}
              />
            ) : null}
            {access.canViewAutomations ? (
              <Button
                variant="outline"
                text="Open automations"
                href={automationsHref}
              />
            ) : null}
          </div>
        </div>
      );
    }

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
