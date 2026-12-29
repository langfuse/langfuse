import {
  Check,
  Copy,
  Download,
  FileText,
  MoreVertical,
  TrashIcon,
} from "@langfuse/icons";
import type { EntityDetailHeaderAction } from "@/src/components/ObservabilityEntityDetailHeader/ObservabilityEntityDetailHeader";
import type { DropdownMenuItemDefinition } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { useShareMenuItems } from "@/src/components/useShareMenuItems";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";
import { ConnectedDetailHeaderActionsMenuController } from "@/src/features/traces/components/ConnectedDetailHeaderActionsMenuController";
import { DeleteTraceDialogController } from "@/src/features/traces/components/DeleteTraceDialogController";
import {
  type OpenPublicShareDialog,
  PublicShareDialogController,
} from "@/src/features/sharing/components/PublicShareDialogController";
import { TopicsTranscriptDialogController } from "@/src/features/traces/components/TopicsTranscriptDialogController";
import { TraceTranscriptDialogController } from "@/src/features/traces/components/TraceTranscriptDialogController";
import {
  useDownloadTraceAsJson,
  type TraceJsonCopyStatus,
} from "@/src/features/traces/hooks/useDownloadTraceAsJson";
import { type useTraceDetailData } from "@/src/features/traces/hooks/useTraceDetailData";
import { useRouter } from "next/router";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useIsAuthenticatedAndProjectMember } from "@/src/features/auth/hooks";
import useIsFeatureEnabled from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { resolveTraceScope } from "@/src/features/traces/fns/resolveTraceScope";
import { useSessionScopeActions } from "@/src/features/traces/hooks/useSessionScopeActions";

type TraceDetailData = NonNullable<
  ReturnType<typeof useTraceDetailData>["data"]
>;

type TraceDetailActionsProps = {
  trace: TraceDetailData | undefined;
  traceContext: "fullscreen" | "peek";
  shareUrl?: string;
  timestamp?: Date;
  deleteRedirectUrl?: string;
  onAfterDelete?: (deletedTraceId: string) => void;
  isPlaceholderData?: boolean;
  children: (actions: readonly EntityDetailHeaderAction[]) => React.ReactNode;
};

/** Owns trace workflows; the shared header renders their action definitions. */
export function TraceDetailActions({
  trace,
  children,
  ...props
}: TraceDetailActionsProps) {
  const router = useRouter();
  const projectId = trace?.projectId ?? "";
  const { isV4 } = useReadPath();
  const isProjectMember = useIsAuthenticatedAndProjectMember(projectId);
  const sessionTimelineEnabled = useIsFeatureEnabled("sessionViewV2Timeline", {
    projectId,
  });
  const { isSessionScope } = resolveTraceScope({
    sessionTimelineEnabled,
    isV4,
    isProjectMember,
    sessionId: trace?.sessionId,
    aggregation: router.query.aggregation,
    context: props.traceContext,
  });
  if (!trace)
    return children([
      {
        id: "download",
        type: "dropdown",
        label: "Download",
        icon: Download,
        iconOnly: true,
        disabled: true,
        items: [],
      },
      {
        id: "trace-options",
        type: "dropdown",
        label: "More actions",
        icon: MoreVertical,
        iconOnly: true,
        placement: "trailing",
        disabled: true,
        items: [],
      },
    ]);
  // Scope switches must keep the detail body's controller ancestry unchanged.
  return (
    <TraceTranscriptDialogController
      projectId={trace.projectId}
      traceId={trace.id}
      timestamp={trace.timestamp}
    >
      {({ openDialog: openTranscriptDialog }) => (
        <TopicsTranscriptDialogController
          projectId={trace.projectId}
          traceId={trace.id}
          timestamp={trace.timestamp}
        >
          {({ openDialog: openTopicsTranscriptDialog }) => (
            <PublicShareDialogController kind="trace">
              {({ openShareDialog }) => (
                <PublicShareDialogController kind="session">
                  {({ openShareDialog: openSessionShareDialog }) => (
                    <LoadedTraceDetailActions
                      trace={trace}
                      isSessionScope={isSessionScope}
                      {...props}
                      onShowTranscript={openTranscriptDialog}
                      onShowTopicsTranscript={openTopicsTranscriptDialog}
                      openShareDialog={openShareDialog}
                      openSessionShareDialog={openSessionShareDialog}
                    >
                      {children}
                    </LoadedTraceDetailActions>
                  )}
                </PublicShareDialogController>
              )}
            </PublicShareDialogController>
          )}
        </TopicsTranscriptDialogController>
      )}
    </TraceTranscriptDialogController>
  );
}

const LARGE_TRACE_DOWNLOAD_DESCRIPTION =
  "Large trace: inputs, outputs and metadata aren't included";

function copyJsonItemDescription(
  copyStatus: TraceJsonCopyStatus,
  omitsLargeFields: boolean,
): string | undefined {
  if (copyStatus.kind === "failed") return copyStatus.message;
  if (omitsLargeFields && copyStatus.kind !== "copied") {
    return LARGE_TRACE_DOWNLOAD_DESCRIPTION;
  }
  return undefined;
}

function LoadedTraceDetailActions({
  trace,
  isSessionScope,
  traceContext,
  shareUrl,
  timestamp,
  deleteRedirectUrl,
  onAfterDelete,
  isPlaceholderData,
  onShowTranscript,
  onShowTopicsTranscript,
  openShareDialog,
  openSessionShareDialog,
  children,
}: Omit<TraceDetailActionsProps, "trace"> & {
  trace: TraceDetailData;
  isSessionScope: boolean;
  onShowTranscript?: () => void;
  onShowTopicsTranscript?: () => void;
  openShareDialog: OpenPublicShareDialog;
  openSessionShareDialog: OpenPublicShareDialog;
}) {
  const sessionActions = useSessionScopeActions({
    projectId: trace.projectId,
    sessionId: trace.sessionId ?? "",
    isPlaceholderData,
    enabled: isSessionScope,
    openShareDialog: openSessionShareDialog,
  });
  const shareItems = useShareMenuItems({
    kind: "trace",
    projectId: trace.projectId,
    objectId: trace.id,
    isPublic: trace.public,
    shareUrl,
    timestamp,
    openShareDialog,
  });
  const {
    handleDownload,
    isDownloading,
    omitsLargeFields,
    handleCopyJson,
    copyStatus,
  } = useDownloadTraceAsJson({
    trace,
    observations: trace.observations,
    traceContext,
    isPlaceholderData,
  });
  const copyItemDescription = copyJsonItemDescription(
    copyStatus,
    omitsLargeFields,
  );
  return (
    <DeleteTraceDialogController
      projectId={trace.projectId}
      traceId={trace.id}
      traceName={trace.name}
      redirectUrl={deleteRedirectUrl}
      onAfterDelete={onAfterDelete}
    >
      {({ disabled: deleteDisabled, openDialog: openDeleteDialog }) => (
        <ConnectedDetailHeaderActionsMenuController
          idItems={[
            { id: trace.id, name: "trace ID" },
            ...(trace.name ? [{ id: trace.name, name: "trace name" }] : []),
          ]}
          projectId={trace.projectId}
          renderMenu={(copyItems) => {
            const items: DropdownMenuItemDefinition[] = [
              ...shareItems,
              ...copyItems,
              ...(onShowTranscript
                ? [
                    {
                      type: "item" as const,
                      id: "show-trace-transcript",
                      title: "Show trace transcript",
                      icon: FileText,
                      badge: <FeatureReleaseStatus status="internal" />,
                      onClick: onShowTranscript,
                    },
                  ]
                : []),
              ...(onShowTopicsTranscript
                ? [
                    {
                      type: "item" as const,
                      id: "show-topics-transcript",
                      title: "Show topics transcript",
                      icon: FileText,
                      badge: <FeatureReleaseStatus status="beta" />,
                      onClick: onShowTopicsTranscript,
                    },
                  ]
                : []),
              { id: "delete-separator", type: "separator" },
              {
                type: "item",
                id: "delete",
                title: "Delete",
                icon: TrashIcon,
                variant: "destructive",
                disabled: deleteDisabled,
                onClick: openDeleteDialog,
              },
            ];
            return children(
              isSessionScope
                ? sessionActions
                : [
                    {
                      id: "download",
                      type: "dropdown",
                      label: "Download",
                      icon: Download,
                      iconOnly: true,
                      isLoading: isDownloading,
                      disabled: Boolean(isDownloading || isPlaceholderData),
                      items: [
                        {
                          type: "item",
                          id: "download-json",
                          title: "Download JSON",
                          description: omitsLargeFields
                            ? LARGE_TRACE_DOWNLOAD_DESCRIPTION
                            : undefined,
                          icon: Download,
                          onClick: () => {
                            handleDownload();
                          },
                        },
                        {
                          type: "item",
                          id: "copy-json",
                          title:
                            copyStatus.kind === "copied"
                              ? "Copied"
                              : "Copy JSON",
                          description: copyItemDescription,
                          icon: copyStatus.kind === "copied" ? Check : Copy,
                          disabled:
                            copyStatus.kind === "copying"
                              ? { reason: "Copying JSON" }
                              : undefined,
                          onClick: () => {
                            handleCopyJson();
                            return false;
                          },
                        },
                      ],
                    },
                    {
                      id: JSON.stringify([
                        "trace-options",
                        trace.id,
                        isPlaceholderData,
                      ]),
                      type: "dropdown",
                      label: "More actions",
                      icon: MoreVertical,
                      iconOnly: true,
                      placement: "trailing",
                      disabled: isPlaceholderData,
                      items,
                    },
                  ],
            );
          }}
        />
      )}
    </DeleteTraceDialogController>
  );
}
