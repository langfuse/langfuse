import { type ComponentProps } from "react";
import { ConnectedSessionListBody } from "@/src/features/sessions/ConnectedSessionListBody";
import { SessionFiltersBanner } from "@/src/features/sessions/SessionFiltersBanner";
import { SessionViewTabs } from "@/src/features/sessions/SessionViewTabs";
import { Button } from "@/src/components/design-system/Button/Button";
import { type FilterState } from "@langfuse/shared";

import { ConnectedModernSessionBodyTimeline } from "@/src/features/sessions/components/ConnectedModernSessionBodyTimeline/ConnectedModernSessionBodyTimeline";
import {
  type EventSession,
  type EventSessionTrace,
} from "@/src/features/sessions/sessionDetailPageTypes";

export type SessionWorkspaceNavigation = {
  activeView: "trace" | "messages";
  activePeek?: ComponentProps<
    typeof ConnectedModernSessionBodyTimeline
  >["activePeek"];
  initialTraceId?: string;
  onViewChange: (value: "trace" | "messages") => void;
  onOpenTrace?: (
    id: string,
    row: EventSessionTrace & { observationId?: string },
  ) => void;
};

type ModernSessionProps = {
  navigation?: SessionWorkspaceNavigation;
  activePeek?: SessionWorkspaceNavigation["activePeek"];
  treeContent?: React.ReactNode;
  viewMode: "conversational" | "list";
  viewTabs: ComponentProps<typeof SessionViewTabs>;
  onSaveView?: () => void;
  canEditFilters?: boolean;
  customization?: NonNullable<
    ComponentProps<typeof ConnectedModernSessionBodyTimeline>["customization"]
  > & {
    onClearFilters: () => void;
  };
  session: Pick<EventSession, "minTimestamp" | "maxTimestamp">;
  tracesState:
    | { type: "loading" }
    | { type: "loaded"; traces: EventSessionTrace[] };
  projectId: string;
  sessionId: string;
  openPeek: (id: string, row: EventSessionTrace) => void;
  traceCommentCounts: Map<string, number> | undefined;
  filterState: FilterState;
  filterMeasurementKey: string;
  onFilterObservationByName: (
    name: string,
    operator: "any of" | "none of",
  ) => void;
};

export function ModernSession({
  viewMode,
  viewTabs,
  onSaveView,
  canEditFilters = true,
  customization,
  session,
  tracesState,
  projectId,
  sessionId,
  openPeek,
  traceCommentCounts,
  filterState,
  filterMeasurementKey,
  onFilterObservationByName,
  navigation,
  activePeek,
  treeContent,
}: ModernSessionProps) {
  const sharedBodyProps = {
    tracesState,
    projectId,
    sessionId,
    sessionMinTimestamp: session.minTimestamp,
    sessionMaxTimestamp: session.maxTimestamp,
    openPeek,
    filterState,
    filterMeasurementKey,
    onFilterObservationByName,
  };
  const emptyViewHeading =
    viewTabs.savedViews.length > 0 ? "Choose a view" : "No pinned views";
  const filterBannerMessage = (() => {
    if (!canEditFilters) {
      return "Legacy filters are active. Clear them to edit or save this view.";
    }
    if (viewTabs.value !== "messages" && viewTabs.value !== "unsaved") {
      return "A custom view is active. Some session data may be hidden.";
    }
    if (customization && customization.activeFilterCount > 0) {
      return "Filters are active. Some session data may be hidden.";
    }
    return "You are viewing a custom session view.";
  })();

  const content = (() => {
    if (navigation?.activeView === "trace") return treeContent;
    if (viewTabs.value === "") {
      return (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <h2 className="text-lg font-bold">{emptyViewHeading}</h2>
          <p className="text-muted-foreground text-sm">
            Pin Messages or a saved view to explore this session, or create a
            custom view.
          </p>
          <Button
            text="Manage views"
            variant="outline"
            onClick={viewTabs.onManageViews}
          />
        </div>
      );
    }
    return (
      <>
        {customization &&
          (customization.activeFilterCount > 0 ||
            viewTabs.value !== "messages") && (
            <SessionFiltersBanner
              onEdit={
                canEditFilters ? customization.onCustomizeView : undefined
              }
              onClear={
                viewTabs.value === "unsaved"
                  ? customization.onClearFilters
                  : undefined
              }
              onSave={onSaveView}
              message={filterBannerMessage}
            />
          )}
        {viewMode === "list" && (
          <ConnectedSessionListBody
            peekTraceId={activePeek?.traceId}
            {...sharedBodyProps}
            traceCommentCounts={traceCommentCounts}
            filterState={filterState.filter(
              (filter) => filter.column !== "traceName",
            )}
            viewLabel={null}
            showInlineToolCalls={true}
            showSystemPrompt={true}
            onCustomizeView={
              canEditFilters ? customization?.onCustomizeView : undefined
            }
            activeFilterCount={
              customization?.activeFilterCount ?? filterState.length
            }
          />
        )}
        {viewMode === "conversational" && (
          <ConnectedModernSessionBodyTimeline
            sidebarMode="fixed"
            customization={customization}
            tracesState={tracesState}
            projectId={projectId}
            sessionId={sessionId}
            openPeek={openPeek}
            activePeek={activePeek}
            initialTraceId={navigation?.initialTraceId}
            filterState={filterState}
          />
        )}
      </>
    );
  })();

  return (
    <>
      <SessionViewTabs
        {...viewTabs}
        leadingTab={
          navigation ? { value: "session-tree", label: "Session" } : undefined
        }
        value={
          navigation?.activeView === "trace" ? "session-tree" : viewTabs.value
        }
        onValueChange={(value) => {
          if (navigation && value === "session-tree") {
            navigation.onViewChange("trace");
            return;
          }
          viewTabs.onValueChange(value);
          navigation?.onViewChange("messages");
        }}
      />
      {content}
    </>
  );
}
