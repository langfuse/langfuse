/* oxlint-disable no-implicit-coercion -- baseline before rule enablement */
import { api, type RouterOutputs } from "@/src/utils/api";
import { getNumberFromMap } from "@/src/utils/map-utils";
import { ActionButtonCountBadge } from "@/src/components/ui/ActionButtonCountBadge";
import { Button } from "@/src/components/ui/button";
import { AnnotateDrawerController } from "@/src/features/scores/components/AnnotateDrawerController";
import { CommentDrawerController } from "@/src/features/comments/CommentDrawerController";
import { ConnectedTraceObservationAddToDropdownMenuController } from "@/src/features/traces/components/ConnectedTraceObservationAddToDropdownMenuController";
import {
  LockIcon,
  MessageSquare,
  MessageSquareOff,
  PlusIcon,
  SquarePen,
} from "@langfuse/icons";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";

type TraceScores =
  RouterOutputs["sessions"]["byIdWithScores"]["traces"][number]["scores"];

export function SessionTraceActionButtons({
  projectId,
  traceId,
  timestamp,
  environment,
  scores,
  traceCommentCounts,
  isV4,
}: {
  projectId: string;
  traceId: string;
  timestamp: Date;
  environment?: string | null;
  scores: TraceScores;
  traceCommentCounts: Map<string, number> | undefined;
  isV4: boolean;
}) {
  const commentCount = getNumberFromMap(traceCommentCounts, traceId);
  // SessionIO already fetches the trace, so this doesn't add an extra request
  const trace = api.traces.byId.useQuery(
    {
      traceId,
      projectId,
      timestamp,
    },
    {
      enabled: typeof traceId === "string",
      trpc: {
        context: {
          skipBatch: true,
        },
      },
      refetchOnMount: false,
    },
  );

  return (
    <div className="flex flex-wrap items-start gap-2">
      {trace.data ? (
        <ConnectedTraceObservationAddToDropdownMenuController
          projectId={projectId}
          traceId={traceId}
          variant="trace"
          input={trace.data.input}
          output={trace.data.output}
          metadata={trace.data.metadata ?? null}
          analyticsData={{ source: "SessionDetail", isV4 }}
        >
          {({ getTriggerProps }) => (
            <Button
              variant="outline"
              size="default"
              className="gap-1.5"
              {...getTriggerProps()}
            >
              <PlusIcon size="base" color="default" />
              <span>Add to</span>
              <DropdownIndicator size="sm" nudge />
            </Button>
          )}
        </ConnectedTraceObservationAddToDropdownMenuController>
      ) : null}
      <div className="flex flex-wrap items-start gap-2">
        <AnnotateDrawerController projectId={projectId}>
          {({ disabled, openDrawer }) => (
            <Button
              variant="outline"
              size="default"
              disabled={disabled}
              onClick={() =>
                openDrawer({
                  scoreTarget: { type: "trace", traceId },
                  scores,
                  analyticsData: {
                    type: "trace",
                    source: "SessionDetail",
                    isV4,
                  },
                  scoreMetadata: {
                    projectId,
                    environment: environment ?? undefined,
                  },
                })
              }
            >
              {disabled ? (
                <LockIcon size="sm" color="default" __rawClassName="mr-1.5" />
              ) : (
                <SquarePen
                  size="base"
                  color="default"
                  __rawClassName="mr-1.5"
                />
              )}
              <span>Annotate</span>
            </Button>
          )}
        </AnnotateDrawerController>
      </div>
      <CommentDrawerController projectId={projectId} count={commentCount}>
        {({ disabled, openDrawer }) => (
          <Button
            type="button"
            variant="outline"
            size="default"
            disabled={disabled}
            onClick={() =>
              openDrawer({
                type: "comments",
                objectId: traceId,
                objectType: "TRACE",
              })
            }
            className="gap-1"
          >
            {disabled ? (
              <MessageSquareOff size="base" color="muted" />
            ) : (
              <>
                <MessageSquare size="base" color="default" />
                <span>{commentCount ? "Comments" : "Comment"}</span>
                {!!commentCount ? (
                  <ActionButtonCountBadge count={commentCount} />
                ) : null}
              </>
            )}
          </Button>
        )}
      </CommentDrawerController>
    </div>
  );
}
