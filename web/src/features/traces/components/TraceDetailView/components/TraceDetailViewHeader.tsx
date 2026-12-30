import { HeaderActionButton } from "@/src/components/HeaderActionButton";
import { prepareTraceAnnotation } from "@/src/features/scores/lib/prepareTraceAnnotation";
/**
 * TraceDetailViewHeader - Extracted header component for TraceDetailView
 *
 * Contains:
 * - Title row with EntityTitle, trace name, options menu
 * - Action buttons (Add to, Annotate, Comment)
 * - Metadata badges (timestamp, environment, release, version, target trace)
 * - Trace-level score chips
 *
 * Memoized to prevent unnecessary re-renders when tab state changes.
 */

import { headerActionClassName } from "@/src/features/traces/components/headerActionClassName";
import { memo, useRef } from "react";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import {
  type TraceDomain,
  type ScoreDomain,
  LangfuseInternalTraceEnvironment,
} from "@langfuse/shared";
import { type WithStringifiedMetadata } from "@/src/utils/clientSideDomainTypes";
import { EntityTitle } from "@/src/components/EntityTitle";
import { DetailViewHeaderShell } from "@/src/features/traces/components/DetailViewHeaderShell";
import { DetailViewHeaderTitleRow } from "@/src/features/traces/components/DetailViewHeaderTitleRow";
import { Metric } from "@/src/components/design-system/Metric/Metric";
import { cn } from "@/src/utils/tailwind";
import { ConnectedDetailHeaderActionsMenuController } from "@/src/features/traces/components/ConnectedDetailHeaderActionsMenuController";
import { AnnotateDrawerController } from "@/src/features/scores/components/AnnotateDrawerController";
import { AnnotationEntryShortcut } from "@/src/features/scores/components/AnnotationEntryShortcut";
import { type AnnotationEntryPoint } from "@/src/features/scores/lib/annotationAnalytics";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { ActionButtonCountBadge } from "@/src/components/ui/ActionButtonCountBadge";
import { ConnectedTraceObservationAddToDropdownMenuController } from "@/src/features/traces/components/ConnectedTraceObservationAddToDropdownMenuController";
import {
  EnvironmentBadge,
  ReleaseBadge,
  VersionBadge,
  TargetTraceBadge,
} from "../../TraceMetadataBadges";
import { resolveEvalExecutionMetadata } from "@/src/features/traces/fns/resolveMetadata";
import { useViewPreferences } from "@/src/features/traces/contexts/ViewPreferencesProvider";
import { useTracePresentation } from "@/src/features/traces/contexts/TracePresentationProvider";
import { CollapsibleBadgeRow } from "@/src/features/traces/components/CollapsibleBadgeRow";
import { useIsMobile } from "@/src/hooks/use-mobile";
import { Button } from "@/src/components/ui/button";
import {
  EllipsisVertical,
  LockIcon,
  MessageSquare,
  MessageSquareOff,
  PlusIcon,
  SquarePen,
} from "@langfuse/icons";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { buildLocalIsoDatePresentation } from "@/src/fns/dates/buildLocalIsoDatePresentation.pure";

export interface TraceDetailViewHeaderProps {
  isLoading?: false;
  trace: Omit<WithStringifiedMetadata<TraceDomain>, "input" | "output"> & {
    latency?: number;
    input: string | null;
    output: string | null;
  };
  parsedMetadata: unknown;
  projectId: string;
  traceScores: WithStringifiedMetadata<ScoreDomain>[];
  commentCount: number | undefined;
  commentDrawerControl: {
    disabled: boolean;
    openDrawer: () => void;
  };
}

const LOADING_BADGE_WIDTHS = ["w-36", "w-24", "w-32", "w-32"];

export const TraceDetailViewHeader = memo(function TraceDetailViewHeader(
  props: TraceDetailViewHeaderProps | { isLoading: true },
) {
  if (props.isLoading === true) return <TraceDetailViewHeaderLoading />;
  return <LoadedTraceDetailViewHeader {...props} />;
});

function TraceDetailViewHeaderLoading() {
  const isMobile = useIsMobile();
  return (
    <DetailViewHeaderShell>
      <DetailViewHeaderTitleRow
        alwaysFold={isMobile}
        title={
          <>
            <div className="bg-skeleton size-6 rounded-sm" />
            <div className="bg-skeleton h-4 w-48 rounded-md" />
          </>
        }
        options={null}
        foldedActions={
          <div className="bg-skeleton ml-auto size-7 rounded-md" />
        }
        actionsKey="loading"
        actions={
          // Sized to the loaded cluster (Add to · Annotate · Comment), so the
          // header does not change its row count when the data lands.
          <>
            <div className="bg-skeleton h-6 w-24 rounded-md" />
            <div className="bg-skeleton h-6 w-28 rounded-md" />
            <div className="bg-skeleton h-6 w-24 rounded-md" />
          </>
        }
      />
      <div className="flex flex-col gap-2">
        <CollapsibleBadgeRow>
          {LOADING_BADGE_WIDTHS.map((width, index) => (
            <Metric key={index}>
              <div className={cn("bg-skeleton rounded-md h-3", width)} />
            </Metric>
          ))}
        </CollapsibleBadgeRow>
      </div>
    </DetailViewHeaderShell>
  );
}

function LoadedTraceDetailViewHeader({
  trace,
  parsedMetadata,
  projectId,
  traceScores,
  commentCount,
  commentDrawerControl,
}: TraceDetailViewHeaderProps) {
  const { isAnnotationMode } = useViewPreferences();
  const { isEmbedded } = useTracePresentation();
  const { isV4 } = useReadPath();
  const isMobile = useIsMobile();
  const mobileActionsTriggerRef = useRef<HTMLButtonElement>(null);
  const commentActionLabel = commentCount ? "Comments" : "Comment";
  const mobileCommentActionLabel =
    commentCount && !commentDrawerControl.disabled
      ? `${commentActionLabel} (${commentCount})`
      : commentActionLabel;
  const targetTraceId =
    trace.environment === LangfuseInternalTraceEnvironment.LLMJudge
      ? resolveEvalExecutionMetadata(parsedMetadata)
      : null;

  const preparedDate = buildLocalIsoDatePresentation({
    date: trace.timestamp,
    accuracy: "millisecond",
  });

  const timestampBadge = preparedDate && (
    <Metric value={preparedDate.display} title={preparedDate.title} />
  );

  return (
    <DetailViewHeaderShell>
      <ConnectedTraceObservationAddToDropdownMenuController
        analyticsData={{ source: "TraceDetail", isV4 }}
        projectId={projectId}
        traceId={trace.id}
        variant="trace"
        input={trace.input}
        output={trace.output}
        metadata={trace.metadata}
        renderMenu={(addToItems) => (
          <AnnotateDrawerController projectId={projectId}>
            {({ disabled: annotationDisabled, openDrawer }) => {
              const openTraceAnnotation = (
                entryPoint: AnnotationEntryPoint = "annotate_button",
              ) =>
                openDrawer(
                  prepareTraceAnnotation({
                    traceId: trace.id,
                    projectId,
                    environment: trace.environment,
                    scores: traceScores,
                    isV4,
                  }),
                  entryPoint,
                );
              return (
                <>
                  <AnnotationEntryShortcut
                    enabled={!isAnnotationMode && !annotationDisabled}
                    variant="detail"
                    onOpen={() => openTraceAnnotation("keyboard_shortcut")}
                  />
                  <DetailViewHeaderTitleRow
                    alwaysFold={isMobile}
                    actionsKey={`${trace.id}|${commentCount ?? 0}|${commentDrawerControl.disabled}|${isAnnotationMode}`}
                    title={
                      <EntityTitle
                        as="span"
                        type="TRACE"
                        title={trace.name || trace.id}
                      />
                    }
                    options={
                      <ConnectedDetailHeaderActionsMenuController
                        idItems={[{ id: trace.id, name: "Trace ID" }]}
                        projectId={projectId}
                        webCallout={{
                          traceId: trace.id,
                          sessionId: trace.sessionId ?? null,
                        }}
                      >
                        {({ getTriggerProps }) => (
                          <HeaderActionButton
                            label="Options"
                            icon={
                              <EllipsisVertical size="base" color="default" />
                            }
                            {...getTriggerProps()}
                          />
                        )}
                      </ConnectedDetailHeaderActionsMenuController>
                    }
                    foldedActions={
                      <ConnectedDetailHeaderActionsMenuController
                        idItems={[{ id: trace.id, name: "Trace ID" }]}
                        projectId={projectId}
                        webCallout={{
                          traceId: trace.id,
                          sessionId: trace.sessionId ?? null,
                        }}
                        renderMenu={(utilityItems) => (
                          <DropdownMenu
                            placement="bottom-end"
                            maxHeight="min(24rem, calc(100dvh - 2rem))"
                            items={[
                              ...(!isAnnotationMode
                                ? [
                                    {
                                      type: "item" as const,
                                      id: "annotate",
                                      title: "Annotate",
                                      icon: annotationDisabled
                                        ? LockIcon
                                        : SquarePen,
                                      disabled: annotationDisabled
                                        ? {
                                            reason:
                                              "You don't have permission to annotate.",
                                          }
                                        : undefined,
                                      onClick: () => {
                                        mobileActionsTriggerRef.current?.focus({
                                          preventScroll: true,
                                        });
                                        openTraceAnnotation();
                                      },
                                    },
                                  ]
                                : []),
                              {
                                type: "item",
                                id: "comments",
                                title: mobileCommentActionLabel,
                                icon: commentDrawerControl.disabled
                                  ? MessageSquareOff
                                  : MessageSquare,
                                disabled: commentDrawerControl.disabled
                                  ? {
                                      reason:
                                        "You don't have permission to comment.",
                                    }
                                  : undefined,
                                onClick: () => {
                                  mobileActionsTriggerRef.current?.focus({
                                    preventScroll: true,
                                  });
                                  commentDrawerControl.openDrawer();
                                },
                              },
                              {
                                type: "submenu" as const,
                                id: "add-to",
                                title: "Add to",
                                icon: PlusIcon,
                                items: addToItems,
                              },
                              {
                                id: "review-actions-separator",
                                type: "separator",
                              },
                              ...utilityItems,
                            ]}
                          >
                            {({ getTriggerProps }) => (
                              <Button
                                variant="outline"
                                size="icon"
                                aria-label="More actions"
                                className="ml-auto shrink-0"
                                {...getTriggerProps({
                                  ref: mobileActionsTriggerRef,
                                })}
                              >
                                <EllipsisVertical size="base" color="default" />
                              </Button>
                            )}
                          </DropdownMenu>
                        )}
                      />
                    }
                    actions={
                      <>
                        <DropdownMenu
                          items={addToItems}
                          maxHeight="24rem"
                          placement="bottom-start"
                        >
                          {({ getTriggerProps }) => (
                            <Button
                              variant="ghost"
                              size="sm"
                              className={headerActionClassName}
                              {...getTriggerProps()}
                            >
                              <PlusIcon size="base" color="default" />
                              <span>Add to</span>
                              <DropdownIndicator size="sm" nudge />
                            </Button>
                          )}
                        </DropdownMenu>
                        {/* Hide annotation buttons in annotation mode (panel shown separately) */}
                        {!isAnnotationMode && (
                          <Tooltip
                            label="Annotate"
                            shortcut={
                              annotationDisabled ? undefined : { keys: ["A"] }
                            }
                          >
                            {({ getTriggerProps }) => (
                              <Button
                                variant="ghost"
                                size="sm"
                                className={headerActionClassName}
                                disabled={annotationDisabled}
                                {...getTriggerProps({
                                  onClick: () => openTraceAnnotation(),
                                })}
                              >
                                {annotationDisabled ? (
                                  <LockIcon size="base" color="default" />
                                ) : (
                                  <SquarePen size="base" color="default" />
                                )}
                                <span>Annotate</span>
                              </Button>
                            )}
                          </Tooltip>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={commentDrawerControl.disabled}
                          onClick={commentDrawerControl.openDrawer}
                          className={headerActionClassName}
                        >
                          {commentDrawerControl.disabled ? (
                            <MessageSquareOff size="base" color="muted" />
                          ) : (
                            <>
                              <MessageSquare size="base" color="default" />
                              <span>{commentActionLabel}</span>
                              {!!commentCount ? (
                                <ActionButtonCountBadge count={commentCount} />
                              ) : null}
                            </>
                          )}
                        </Button>
                      </>
                    }
                    iconOnlyActions={
                      <>
                        <DropdownMenu
                          items={addToItems}
                          maxHeight="24rem"
                          placement="bottom-start"
                        >
                          {({ getTriggerProps }) => (
                            <HeaderActionButton
                              label="Add to"
                              icon={<PlusIcon size="base" />}
                              {...getTriggerProps()}
                            />
                          )}
                        </DropdownMenu>
                        {!isAnnotationMode && (
                          <HeaderActionButton
                            label="Annotate"
                            icon={
                              annotationDisabled ? (
                                <LockIcon size="base" />
                              ) : (
                                <SquarePen size="base" />
                              )
                            }
                            shortcut={annotationDisabled ? undefined : "A"}
                            disabled={annotationDisabled}
                            onClick={() => openTraceAnnotation()}
                          />
                        )}
                        <HeaderActionButton
                          label={mobileCommentActionLabel}
                          count={
                            commentDrawerControl.disabled
                              ? undefined
                              : commentCount
                          }
                          icon={
                            commentDrawerControl.disabled ? (
                              <MessageSquareOff size="base" />
                            ) : (
                              <MessageSquare size="base" />
                            )
                          }
                          disabled={commentDrawerControl.disabled}
                          onClick={commentDrawerControl.openDrawer}
                        />
                      </>
                    }
                  />
                </>
              );
            }}
          </AnnotateDrawerController>
        )}
      />

      {/* Metadata badges */}
      {!isEmbedded && (
        <div className="flex flex-col gap-2">
          {/* Timestamp alone in annotation mode; otherwise first in the badge row */}
          {isAnnotationMode && timestampBadge}
          {!isAnnotationMode && (
            <CollapsibleBadgeRow>
              {timestampBadge}
              {targetTraceId && (
                <TargetTraceBadge
                  targetTraceId={targetTraceId}
                  projectId={projectId}
                />
              )}
              {trace.environment && (
                <EnvironmentBadge environment={trace.environment} />
              )}
              {trace.release && <ReleaseBadge release={trace.release} />}
              {trace.version && <VersionBadge version={trace.version} />}
            </CollapsibleBadgeRow>
          )}
        </div>
      )}
    </DetailViewHeaderShell>
  );
}
