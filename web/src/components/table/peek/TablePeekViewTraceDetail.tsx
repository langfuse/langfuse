import { usePeekData } from "@/src/components/table/peek/hooks/usePeekData";
import { createPeekHeaderActions } from "@/src/components/ObservabilityEntityDetailHeader/fns/createPeekHeaderActions";
import { useRouter } from "next/router";
import { useRef } from "react";
import { TraceDetailActions } from "@/src/features/traces/components/TraceDetailActions";
import { TraceDetailBody } from "@/src/features/traces/components/TraceDetailBody";
import {
  TablePeekView,
  shouldClosePeekAfterDelete,
} from "@/src/components/table/peek";
import { resolvePeekTraceParams } from "@/src/components/table/peek/resolvePeekTraceParams";
import { buildTracePath } from "@langfuse/shared";
import { useIsAuthenticatedAndProjectMember } from "@/src/features/auth/hooks";
import { getTraceScopeTabs } from "@/src/features/traces/fns/getTraceScopeTabs";
import { getTraceScopeQuery } from "@/src/features/traces/fns/getTraceScopeQuery";
import useIsFeatureEnabled from "@/src/features/feature-flags/hooks/useIsFeatureEnabled";
import { resolveTraceScope } from "@/src/features/traces/fns/resolveTraceScope";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { api } from "@/src/utils/api";

export const TablePeekViewTraceDetail = (
  props: Omit<
    React.ComponentProps<typeof TablePeekView>,
    "children" | "title"
  > & {
    projectId: string;
    layout?: React.ComponentProps<typeof TraceDetailBody>["layout"];
    disableScopeToggle?: boolean;
  },
) => {
  const { projectId, layout, disableScopeToggle, ...tablePeekViewProps } =
    props;

  const router = useRouter();
  const utils = api.useUtils();
  const sessionTimelineEnabled = useIsFeatureEnabled("sessionViewV2Timeline", {
    projectId,
  });
  const { isV4 } = useReadPath();
  const { traceId, timestamp } = resolvePeekTraceParams({
    reader: "trace",
    peek: router.query.peek as string | undefined,
    traceId: router.query.traceId as string | undefined,
    timestamp: router.query.timestamp,
  });

  // Live handle on the peeked trace id: an in-flight delete that resolves after
  // K/J-navigation reads the CURRENT peek here (not the stale value captured
  // when the delete was fired), so it only closes the peek it actually deleted.
  const peekIdRef = useRef(traceId);
  peekIdRef.current = traceId;

  const trace = usePeekData({
    projectId,
    traceId,
    timestamp,
  });
  // The URL already names the next trace while its data is still the previous
  // one. Keep the title on the trace that is on screen.
  const displayedTraceId =
    trace.isPlaceholderData && trace.data?.id ? trace.data.id : traceId;
  const isProjectMember = useIsAuthenticatedAndProjectMember(projectId);
  const sessionId = trace.data?.sessionId;
  const { canSelectSession, isSessionScope, showScopeToggle } =
    resolveTraceScope({
      sessionTimelineEnabled,
      isV4,
      isProjectMember,
      sessionId,
      aggregation: router.query.aggregation,
      context: "peek",
    });

  const actionProps = {
    trace: trace.data,
    traceContext: "peek" as const,
    shareUrl: traceId
      ? buildTracePath({
          projectId,
          traceId,
          timestamp,
          aggregation:
            router.query.aggregation === "session" ? "session" : "trace",
        })
      : undefined,
    timestamp,
    onAfterDelete: (deletedTraceId: string) => {
      if (shouldClosePeekAfterDelete(peekIdRef.current, deletedTraceId)) {
        tablePeekViewProps.closePeek();
      }
    },
  };

  const titleTabs = (() => {
    if (disableScopeToggle) return undefined;
    if (tablePeekViewProps.titleTabs) return tablePeekViewProps.titleTabs;
    if (!showScopeToggle) return undefined;
    return getTraceScopeTabs({
      value: isSessionScope ? "session" : "trace",
      canSelectSession,
      onValueChange: (next) => {
        const query = getTraceScopeQuery(
          router.query,
          next,
          [
            ...(trace.data?.observations ?? []),
            ...(sessionId
              ? (utils.sessions.observationsForSessionFromEvents.getData({
                  projectId,
                  sessionId,
                })?.observations ?? [])
              : []),
          ],
          sessionId
            ? utils.sessions.tracesFromEvents.getData({
                projectId,
                sessionId,
              })
            : undefined,
        );
        return router.replace({ pathname: router.pathname, query }, undefined, {
          shallow: true,
        });
      },
    });
  })();

  return (
    <TablePeekView
      {...tablePeekViewProps}
      itemType={isSessionScope ? "SESSION" : tablePeekViewProps.itemType}
      title={isSessionScope && sessionId ? sessionId : displayedTraceId}
      titleTabs={titleTabs}
      hideExpandToggle
      preserveContentAcrossItems
    >
      {({
        itemType,
        title,
        titleTabs,
        itemId,
        detailNavigationKey,
        resolveDetailNavigationPath,
        ...peekControls
      }) => (
        <TraceDetailActions
          isPlaceholderData={trace.isPlaceholderData}
          {...actionProps}
        >
          {(traceActions) => (
            <TraceDetailBody
              trace={trace.data}
              context="peek"
              layout={layout}
              truncatedAtObservations={trace.truncatedAtObservations}
              isPlaceholderData={trace.isPlaceholderData}
              rootIOStatus={trace.rootIOStatus}
              unavailable={
                trace.isNotFound || trace.isUnauthorized
                  ? {
                      isRetrying: trace.isFetching,
                      onRetry: trace.refetch,
                    }
                  : undefined
              }
              header={{
                variant: "peek",
                headerProps: {
                  itemType,
                  title,
                  titleTabs,
                  actions: [
                    ...traceActions,
                    ...createPeekHeaderActions({
                      ...peekControls,
                      navigation:
                        detailNavigationKey && resolveDetailNavigationPath
                          ? {
                              itemId,
                              listKey: detailNavigationKey,
                              resolvePath: resolveDetailNavigationPath,
                            }
                          : undefined,
                    }),
                  ],
                },
              }}
            />
          )}
        </TraceDetailActions>
      )}
    </TablePeekView>
  );
};
