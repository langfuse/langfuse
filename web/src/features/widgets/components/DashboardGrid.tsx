import { Responsive, type Layout } from "react-grid-layout";
import {
  contentSizedGridLayout,
  contentSizedResizeRows,
  MIN_TEXT_CARD_ROWS,
  dashboardGridCompactType,
  persistedGridLayout,
} from "../dashboardGridContentHeight";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";
import {
  DashboardWidget,
  type WidgetPlacement,
} from "@/src/features/widgets/components/DashboardWidget";
import { type WidgetExportSource } from "@/src/features/widgets/utils/import-export-utils";
import {
  PresetDashboardWidget,
  type PresetPlacement,
} from "../components/PresetDashboardWidget";
import type { ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { type FilterState } from "@langfuse/shared";
import {
  type CSSProperties,
  useState,
  useEffect,
  useCallback,
  useRef,
} from "react";
import { useDashboardGridWidth } from "@/src/features/widgets/hooks/useDashboardGridWidth";
import { type PresetSelection } from "@/src/features/dashboard/components/home-preset-registry";
import { useDashboardChartSync } from "@/src/features/dashboard/hooks/DashboardChartSyncProvider";
import { useSharedChartTimeRange } from "@/src/features/widgets/chart-library/useSharedChartTimeRange";

export type WidgetDuplicateSurface = "grid_menu" | "grid_toolbar";
export type DashboardPlacement = WidgetPlacement | PresetPlacement;

// Controls inside a card header keep their own clicks; the rest of the header drags the card.
const DRAG_CANCEL = "button, a, input, [role='tab'], [role='combobox']";

// Hook to detect screen size
function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(false);

  useEffect(() => {
    const media = window.matchMedia(query);
    const syncMatches = () => setMatches(media.matches);
    syncMatches();
    media.addEventListener("change", syncMatches);
    return () => media.removeEventListener("change", syncMatches);
  }, [query]);

  return matches;
}

const SNAP_GRID_FADE_RADIUS = 360;

const SNAP_GRID_DASH = 3;

/** One dashed line through the middle of each gap between grid cells. */
function snapGridLines(col: number, row: number, gap: number): CSSProperties {
  const stepX = col + gap;
  const stepY = row + gap;
  const x = col + gap / 2;
  const y = row + gap / 2;
  // Whole dashes per tile keep the repeat seamless; the count nearest the
  // dash length keeps both directions looking the same.
  const dashes = (length: number) =>
    Math.max(1, Math.round(length / (SNAP_GRID_DASH * 2)));
  return {
    backgroundColor: "var(--color-border-contrast)",
    maskImage: `url("data:image/svg+xml,${encodeURIComponent(
      `<svg xmlns='http://www.w3.org/2000/svg' width='${stepX}' height='${stepY}'><g stroke='black' stroke-dasharray='0.5 0.5'><line x1='${x}' y1='0' x2='${x}' y2='${stepY}' pathLength='${dashes(stepY)}'/><line x1='0' y1='${y}' x2='${stepX}' y2='${y}' pathLength='${dashes(stepX)}'/></g></svg>`,
    )}")`,
    maskSize: `${stepX}px ${stepY}px`,
  };
}

export function DashboardGrid({
  widgets,
  onChange,
  canEdit,
  dashboardId,
  projectId,
  readPath,
  dateRange,
  filterState,
  onDeleteWidget,
  dashboardOwner,
  getWidgetSchedulerId,
  onLockedEditAttempt,
  readOnly,
  duplicateSurface = "grid_menu",
  onDuplicateWidget,
  onDuplicatePreset,
  onEditPreset,
  onTimeRangeSelect,
}: {
  widgets: DashboardPlacement[];
  onChange: (widgets: DashboardPlacement[]) => void;
  canEdit: boolean;
  dashboardId: string;
  projectId: string;
  /** Resolved by the page controller — widgets must not guess the version. */
  readPath: ResolvedReadPath;
  dateRange: { from: Date; to: Date } | undefined;
  filterState: FilterState;
  onDeleteWidget: (tileId: string) => void;
  dashboardOwner: "LANGFUSE" | "PROJECT" | undefined;
  getWidgetSchedulerId?: (widgetPlacementId: string) => string;
  /**
   * Present on Langfuse-managed (read-only) dashboards: tiles keep their edit
   * affordances and route edit attempts here (clone-first flow). Layout
   * changes still arrive via onChange — the caller decides whether to persist
   * or route them through the same flow.
   */
  onLockedEditAttempt?: () => void;
  /** Pure viewing surface (e.g. Home): tiles render no edit affordances. */
  readOnly?: boolean;
  duplicateSurface?: WidgetDuplicateSurface;
  /** Clone a tile's widget next to it (editable dashboards only). */
  onDuplicateWidget?: (
    anchor: WidgetPlacement,
    widget: WidgetExportSource,
    surface: WidgetDuplicateSurface,
  ) => void;
  /** Duplicate a preset card next to it (editable dashboards only). */
  onDuplicatePreset?: (
    anchor: PresetPlacement,
    surface: WidgetDuplicateSurface,
    selection: PresetSelection,
  ) => void;
  onEditPreset?: (
    placement: PresetPlacement,
    selection: PresetSelection,
  ) => void;
  onTimeRangeSelect?: (range: { from: Date; to: Date }) => void;
}) {
  const hoverSync = useDashboardChartSync();
  const timeRange = useSharedChartTimeRange(onTimeRangeSelect);
  const chartSync = timeRange
    ? {
        ...hoverSync,
        onTimeRangeSelect: timeRange.commit,
        timeRangeSync: timeRange,
      }
    : hoverSync;
  const [contentHeights, setContentHeights] = useState<Record<string, number>>(
    {},
  );
  const handleContentHeightChange = useCallback(
    (placementId: string, height: number | null) => {
      setContentHeights((current) => {
        if (height === null) {
          if (!(placementId in current)) return current;
          const next = { ...current };
          delete next[placementId];
          return next;
        }
        if (current[placementId] === height) return current;
        return { ...current, [placementId]: height };
      });
    },
    [],
  );
  const [textCardIds, setTextCardIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const handleTextCardChange = useCallback(
    (placementId: string, isTextCard: boolean) => {
      setTextCardIds((current) => {
        if (current.has(placementId) === isTextCard) return current;
        const next = new Set(current);
        if (isTextCard) next.add(placementId);
        else next.delete(placementId);
        return next;
      });
    },
    [],
  );
  // Matches the page padding (p-3) around the grid.
  const GRID_GAP = 12;
  const { ref: containerRef, width, rowHeight } = useDashboardGridWidth();

  // Detect if screen is medium or smaller (below 1024px). Exact complement of
  // Tailwind's `lg:` breakpoint: widget content uses `lg:` variants for its
  // grid-mode sizing (e.g. smaller chart flex bases that rely on grow), so the
  // stacked layout must never overlap them. (LFE-10813)
  const isSmallScreen = useMediaQuery("(max-width: 1023.98px)");
  // On touch a swipe over a card header scrolls the page; only the grip drags.
  const isTouch = useMediaQuery("(pointer: coarse), (hover: none)");

  const contentSizedIds = new Set(
    widgets
      .filter(
        (widget) =>
          widget.type === "widget" &&
          widget.x_size === 12 &&
          contentHeights[widget.id],
      )
      .map((widget) => widget.id),
  );
  const minRows = (placementId: string) => {
    if (contentSizedIds.has(placementId)) return 0;
    return textCardIds.has(placementId) ? MIN_TEXT_CARD_ROWS : 2;
  };
  const measuredLayout = contentSizedGridLayout(
    widgets,
    contentHeights,
    rowHeight,
    GRID_GAP,
  );
  const layout = widgets.map((w, index) => {
    const contentHeight = contentHeights[w.id];
    const contentRows = contentHeight
      ? Math.ceil((contentHeight + GRID_GAP) / (rowHeight + GRID_GAP))
      : 0;

    return {
      ...measuredLayout[index]!,
      h:
        w.type === "preset" && w.presetId === "home-score-analytics"
          ? Math.max(w.y_size, contentRows)
          : measuredLayout[index]!.h,
      isResizable: canEdit,
      isDraggable: canEdit && !isSmallScreen,
      minW: 2,
      minH: Math.min(w.y_size, minRows(w.id)),
    };
  });

  const holdContentSizedRows = (
    _layout: Layout[],
    startItem: Layout,
    item: Layout,
    placeholder: Layout,
  ) => {
    if (!contentSizedIds.has(item.i)) return;
    const rows = contentSizedResizeRows(item, startItem.h);
    item.h = rows;
    placeholder.h = rows;
  };

  // Each card's position and size as the grid held it when a drag or resize began.
  const gestureStartLayout = useRef(new Map<string, string>());
  const rememberGestureStart = (gridLayout: any[]) => {
    gestureStartLayout.current = new Map(
      gridLayout.map((item) => [
        item.i,
        `${item.x},${item.y},${item.w},${item.h}`,
      ]),
    );
  };

  const handleLayoutChange = (newLayout: any[]) => {
    // Safety checks: prevent layout changes on small screens and when editing is disabled
    // This prevents unintended saves during responsive transitions or on mobile devices
    if (!canEdit || isSmallScreen) return;

    // Additional safety: ensure the layout change is meaningful
    if (!newLayout || newLayout.length === 0) return;

    // A press on a drag or resize handle without a move leaves the layout as it was.
    const unchanged = newLayout.every(
      (item) =>
        gestureStartLayout.current.get(item.i) ===
        `${item.x},${item.y},${item.w},${item.h}`,
    );
    if (unchanged) return;

    const updatedWidgets = persistedGridLayout(
      widgets,
      newLayout,
      contentSizedIds,
      textCardIds,
    );

    onChange(updatedWidgets);
  };

  const [isGestureActive, setIsGestureActive] = useState(false);
  const handleGestureStart = (gridLayout: Layout[]) => {
    rememberGestureStart(gridLayout);
    setIsGestureActive(true);
  };
  const handleGestureStop = (newLayout: Layout[]) => {
    setIsGestureActive(false);
    handleLayoutChange(newLayout);
  };
  const snapColumnWidth = width === null ? 0 : (width - GRID_GAP * 11) / 12;
  const snapFadeRef = useRef<HTMLDivElement | null>(null);
  const followPointer = (
    _layout: Layout[],
    _oldItem: Layout,
    _newItem: Layout,
    _placeholder: Layout,
    event: MouseEvent | TouchEvent,
  ) => {
    const layer = snapFadeRef.current;
    const point = "touches" in event ? event.touches[0] : event;
    if (!layer || !point) return;
    const box = layer.getBoundingClientRect();
    layer.style.setProperty("--snap-x", `${point.clientX - box.left}px`);
    layer.style.setProperty("--snap-y", `${point.clientY - box.top}px`);
  };

  // Dispatch a placement to its renderer: "preset" placements render a
  // registered curated component; "widget" placements render the generic
  // query-backed widget.
  const renderPlacement = (widget: DashboardPlacement) =>
    widget.type === "preset" ? (
      <PresetDashboardWidget
        dashboardId={dashboardId}
        chartSync={chartSync}
        projectId={projectId}
        readPath={readPath}
        placement={widget}
        dateRange={dateRange}
        filterState={filterState}
        onDeleteWidget={onDeleteWidget}
        dashboardOwner={dashboardOwner || "PROJECT"}
        schedulerId={getWidgetSchedulerId?.(widget.id)}
        onLockedEditAttempt={onLockedEditAttempt}
        readOnly={readOnly}
        onEditPreset={onEditPreset}
        showDuplicateButton={duplicateSurface === "grid_toolbar"}
        onDuplicatePreset={
          onDuplicatePreset
            ? (anchor, selection) =>
                onDuplicatePreset(anchor, duplicateSurface, selection)
            : undefined
        }
        heightBehavior={
          widget.presetId === "home-score-analytics"
            ? {
                mode: "content",
                onHeightChange: handleContentHeightChange,
              }
            : { mode: "fixed" }
        }
      />
    ) : (
      <DashboardWidget
        allowLogYAxis
        onContentHeightChange={handleContentHeightChange}
        onTextCardChange={handleTextCardChange}
        dashboardId={dashboardId}
        chartSync={chartSync}
        projectId={projectId}
        readPath={readPath}
        placement={widget}
        dateRange={dateRange}
        filterState={filterState}
        onDeleteWidget={onDeleteWidget}
        dashboardOwner={dashboardOwner || "PROJECT"}
        schedulerId={getWidgetSchedulerId?.(widget.id)}
        onLockedEditAttempt={onLockedEditAttempt}
        readOnly={readOnly}
        showDuplicateButton={duplicateSurface === "grid_toolbar"}
        onDuplicateWidget={
          onDuplicateWidget
            ? (anchor, widget) =>
                onDuplicateWidget(anchor, widget, duplicateSurface)
            : undefined
        }
      />
    );

  // Render flex layout for small screens
  if (isSmallScreen) {
    return (
      <div className="flex w-full flex-col gap-3">
        {widgets
          .slice()
          .sort((a, b) => a.y - b.y || a.x - b.x) // Sort by position for consistent order
          .map((widget) => (
            <div
              key={widget.id}
              data-placement-id={widget.id}
              className="w-full"
              // Fixed height for query widgets (their charts fill whatever
              // space they get); presets size to their content like the
              // stacked bespoke Home did.
              style={{
                height:
                  widget.type === "preset" || contentSizedIds.has(widget.id)
                    ? "auto"
                    : "300px",
              }}
            >
              {renderPlacement(widget)}
            </div>
          ))}
      </div>
    );
  }

  // Desktop grid. Small screens render the stacked layout above.
  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      {width !== null && isGestureActive && (
        // The snap grid shows around the pointer and fades out with distance.
        <div
          ref={snapFadeRef}
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 h-full"
          style={{
            width,
            maskImage: `radial-gradient(circle ${SNAP_GRID_FADE_RADIUS}px at var(--snap-x, -9999px) var(--snap-y, -9999px), black 25%, transparent 100%)`,
          }}
        >
          <div
            className="h-full w-full"
            style={snapGridLines(snapColumnWidth, rowHeight, GRID_GAP)}
          />
        </div>
      )}
      {width !== null && (
        <Responsive
          className="layout"
          width={width}
          layouts={{ lg: layout }}
          cols={{ lg: 12, md: 12, sm: 12, xs: 12, xxs: 12 }}
          margin={[GRID_GAP, GRID_GAP]}
          containerPadding={[0, 0]}
          rowHeight={rowHeight}
          isDraggable={canEdit}
          isResizable={canEdit}
          compactType={dashboardGridCompactType}
          onDragStart={handleGestureStart}
          onResizeStart={handleGestureStart}
          onDrag={followPointer}
          onResize={(gridLayout, startItem, item, placeholder, event) => {
            holdContentSizedRows(gridLayout, startItem, item, placeholder);
            followPointer(gridLayout, startItem, item, placeholder, event);
          }}
          onDragStop={handleGestureStop} // Save immediately when drag stops
          onResizeStop={handleGestureStop} // Save immediately when resize stops
          draggableHandle={
            isTouch ? ".drag-handle" : ".drag-handle, [data-card-drag-handle]"
          }
          draggableCancel={DRAG_CANCEL}
          useCSSTransforms
        >
          {widgets.map((widget) => (
            <div
              key={widget.id}
              data-placement-id={widget.id}
              className="max-h-full max-w-full"
            >
              {renderPlacement(widget)}
            </div>
          ))}
        </Responsive>
      )}
    </div>
  );
}
