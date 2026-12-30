/* oxlint-disable typescript/no-deprecated -- Retained for legacy dropdown compatibility. */
/* eslint-disable @repo/no-length-as-boolean */
/* eslint-disable no-nested-ternary */
import React, { useCallback, useMemo, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { SessionSidebar } from "@/src/features/sessions/components/SessionSidebar/SessionSidebar";
import { SessionSidebarTraceCard } from "@/src/features/sessions/components/SessionSidebarTraceCard/SessionSidebarTraceCard";
import {
  ChevronDown,
  ListFilter,
  MoreHorizontal,
  Pencil,
  Save,
  Search,
  X,
} from "@langfuse/icons";
import { type FilterState } from "@langfuse/shared";

import { renderFilterIcon } from "@/src/components/ItemBadge";
import { SessionVirtualizedRow } from "@/src/features/sessions/SessionVirtualizedRow";
import { type EventSessionTrace } from "@/src/features/sessions/sessionDetailPageTypes";
import {
  ModernSessionViewDropdownMenu,
  type ModernSessionViewDropdownMenuControls,
} from "@/src/features/sessions/ModernSessionViewDropdownMenu";
import { SESSION_DETAIL_VIEW_TRIGGER_ID } from "@/src/features/sessions/session-detail-presets";
import {
  formatIdleGap,
  IDLE_GAP_THRESHOLD_SECONDS,
} from "@/src/features/sessions/sessionIdleGap";
import { Input } from "@/src/components/ui/input";
import { Button } from "@/src/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
} from "@/src/components/ui/dropdown-menu";
import { DropdownMenu as DesignSystemDropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { FilterSummary } from "@/src/features/filters/components/FilterSummary";
import { QueryTokens } from "@/src/components/design-system/QueryTokens/QueryTokens";
import { deriveQueryTokens } from "@/src/features/search-bar/lib/fns/deriveQueryTokens";
import { EVENTS_FIELD_REGISTRY } from "@/src/features/search-bar/lib/fields";
import { filterStateToQueryText } from "@/src/features/search-bar/lib/filter-state-to-query";

import { formatIntervalSeconds } from "@/src/fns/formatting/formatIntervalSeconds.pure";
import { cn } from "@/src/utils/tailwind";

const OBSERVATION_LIST_OVERSCAN = 5;
const SIDEBAR_AUTO_FOLLOW_IDLE_MS = 750;

type ObservationListRow = {
  id: string;
  name: string | null;
  type: string;
  latency: number | null;
};

type ObservationListRowsState =
  | { type: "loading" }
  | { type: "error" }
  | { type: "trace-io-only" }
  | { type: "empty"; hasFilters: boolean }
  | { type: "loaded"; rows: ObservationListRow[] };

export type ModernSessionSidebarTrace = {
  trace: EventSessionTrace;
  turnNumber: number;
  idleGapSeconds: number | null;
  observations: ObservationListRow[] | null | undefined;
  hasMatchingTraceLevelIO: boolean;
};

const EMPTY_TRACES: ModernSessionSidebarTrace[] = [];

export type ModernSessionSidebarFilterControls =
  ModernSessionViewDropdownMenuControls & {
    activeFilterCount: number;
    activeFilters: FilterState;
    activeViewName: string | undefined;
    selectedViewId: string | null;
    onClearFilters: () => void;
  };

function ObservationListRows({
  state,
  onSelectObservation,
  onFilterObservationByName,
}:
  | {
      state: Extract<
        ObservationListRowsState,
        { type: "loading" | "error" | "trace-io-only" | "empty" }
      >;
      onSelectObservation?: never;
      onFilterObservationByName?: never;
    }
  | {
      state: Extract<ObservationListRowsState, { type: "loaded" }>;
      onSelectObservation: (observationId: string) => void;
      onFilterObservationByName?: (
        name: string,
        operator: "any of" | "none of",
      ) => void;
    }) {
  if (state.type === "loading") {
    return (
      <div className="flex flex-col gap-1 px-1 py-2">
        <div className="bg-muted h-3 w-3/4 animate-pulse rounded-sm" />
        <div className="bg-muted h-3 w-1/2 animate-pulse rounded-sm" />
      </div>
    );
  }

  if (state.type === "empty") {
    return (
      <p className="text-muted-foreground px-1 py-2 text-xs">
        {state.hasFilters
          ? "No matching child observations"
          : "No child observations"}
      </p>
    );
  }

  if (state.type === "trace-io-only") {
    return (
      <div className="border-border bg-border/40 text-foreground rounded-sm border px-2 py-1.5 text-xs">
        Trace-level I/O only
      </div>
    );
  }

  if (state.type === "error") {
    return (
      <p className="text-muted-foreground px-1 py-2 text-xs">
        Failed to load observations
      </p>
    );
  }

  if (!onSelectObservation) {
    throw new Error("Loaded observation rows require a selection handler");
  }

  return (
    <div className="flex flex-col">
      {state.rows.map((observation) => {
        const name = observation.name;
        return (
          <div
            key={observation.id}
            className="ph-no-capture hover:bg-foreground/10 -mr-2 -ml-1 flex items-center rounded-sm transition-colors duration-150"
          >
            <button
              type="button"
              onClick={() => onSelectObservation(observation.id)}
              className="flex min-w-0 flex-1 items-center gap-2 px-1 py-1 text-left"
            >
              {renderFilterIcon(observation.type)}
              <span
                className="text-muted-foreground min-w-0 flex-1 truncate text-[13px]"
                title={observation.name ?? observation.id}
              >
                {observation.name ?? observation.id}
              </span>
              {observation.latency !== null && observation.type !== "EVENT" ? (
                <span className="text-muted-foreground shrink-0 font-mono text-[11px]">
                  {formatIntervalSeconds(observation.latency)}
                </span>
              ) : null}
            </button>
            {name && onFilterObservationByName ? (
              <DesignSystemDropdownMenu
                placement="bottom-end"
                items={[
                  {
                    type: "item",
                    id: "include-name",
                    title: "Only show observations with the same name",
                    onClick: () => onFilterObservationByName(name, "any of"),
                  },
                  {
                    type: "item",
                    id: "exclude-name",
                    title: "Exclude observations with the same name",
                    onClick: () => onFilterObservationByName(name, "none of"),
                  },
                ]}
              >
                {({ getTriggerProps }) => (
                  <Button
                    {...getTriggerProps()}
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground hover:text-muted-foreground -my-1 -mr-0.5 h-7 w-7 shrink-0 hover:bg-transparent"
                    aria-label={`Actions for ${name}`}
                  >
                    <MoreHorizontal size="base" color="default" />
                  </Button>
                )}
              </DesignSystemDropdownMenu>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

const TurnCard = React.memo(
  ({
    sidebarTrace,
    selectIndex,
    isActive,
    isCollapsed,
    onToggleCollapse,
    onSelect,
    hasFilters,
    onFilterObservationByName,
  }: {
    sidebarTrace: ModernSessionSidebarTrace;
    selectIndex: number;
    isActive: boolean;
    isCollapsed: boolean;
    onToggleCollapse: (traceId: string) => void;
    onSelect: (index: number, observationId?: string) => void;
    hasFilters: boolean;
    onFilterObservationByName?: (
      name: string,
      operator: "any of" | "none of",
    ) => void;
  }) => {
    const { trace, turnNumber, observations, hasMatchingTraceLevelIO } =
      sidebarTrace;
    const isTraceLevelIOOnly =
      hasMatchingTraceLevelIO && observations?.length === 0;
    const observationListClassName = useMemo(() => {
      if (isTraceLevelIOOnly) return "-mx-1 mt-2";
      if (observations?.length) return "mt-2";
      return "-mx-1";
    }, [isTraceLevelIOOnly, observations?.length]);

    return (
      <div
        onClick={(event) => {
          if (!isTraceLevelIOOnly) return;
          if ((event.target as Element).closest("button, [role='button']")) {
            return;
          }
          onSelect(selectIndex);
        }}
        className={cn(
          "ph-no-capture group hover:bg-muted/60 rounded-sm border border-transparent p-2 transition-colors duration-150",
          isActive && "border-primary-accent/50 bg-background dark:bg-muted",
          isTraceLevelIOOnly && "cursor-pointer",
        )}
        data-observation-list-active={isActive}
      >
        <div className="flex w-full items-center gap-2">
          <button
            type="button"
            onClick={() => onSelect(selectIndex)}
            className="flex min-w-0 flex-1 items-center gap-2 text-left"
            aria-current={isActive ? "true" : undefined}
          >
            <span className="border-border bg-tertiary text-foreground flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border font-mono text-[10px]">
              {turnNumber}
            </span>
            <span
              className="min-w-0 flex-1 truncate text-[13px] font-bold"
              title={trace.name ?? "Trace"}
            >
              {trace.name ?? "Trace"}
            </span>
          </button>
          <button
            type="button"
            aria-label={isCollapsed ? "Expand turn" : "Collapse turn"}
            onClick={() => onToggleCollapse(trace.id)}
            className="text-muted-foreground -my-2 -mr-2.5 -ml-2 flex h-8 w-8 shrink-0 items-center justify-center"
          >
            <ChevronDown
              size="sm"
              __rawClassName={cn(
                "transition-transform duration-150",
                isCollapsed ? "-rotate-90" : "rotate-0",
              )}
            />
          </button>
        </div>
        {!isCollapsed ? (
          <div className={observationListClassName}>
            {observations === undefined ? (
              <ObservationListRows state={{ type: "loading" }} />
            ) : observations === null ? (
              <ObservationListRows state={{ type: "error" }} />
            ) : observations.length === 0 ? (
              <ObservationListRows
                state={
                  isTraceLevelIOOnly
                    ? { type: "trace-io-only" }
                    : { type: "empty", hasFilters }
                }
              />
            ) : (
              <ObservationListRows
                state={{ type: "loaded", rows: observations }}
                onSelectObservation={(observationId) =>
                  onSelect(selectIndex, observationId)
                }
                onFilterObservationByName={onFilterObservationByName}
              />
            )}
          </div>
        ) : null}
      </div>
    );
  },
);
TurnCard.displayName = "TurnCard";

function FilterSummaryTooltip({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <CustomTooltip
      placement="bottom"
      padding="uniform"
      width="spacious"
      content={<div className="ph-no-capture max-w-[19rem]">{children}</div>}
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          className="ph-no-capture text-muted-foreground min-w-0 overflow-hidden font-mono text-[10px] text-ellipsis whitespace-nowrap"
          tabIndex={0}
        >
          {label}
        </span>
      )}
    </CustomTooltip>
  );
}

export function ModernSessionSidebar(
  props: (
    | { state: "loading" }
    | {
        state: "loaded";
        traces: ModernSessionSidebarTrace[];
        activeTraceId: string | undefined;
        peekTraceId?: string;
        search: string;
        onSearchChange: (search: string) => void;
        expandedTraceIds: ReadonlySet<string>;
        onToggleTraceExpanded: (traceId: string) => void;
        onSelect: (index: number, observationId?: string) => void;
        onVisibleTraceIdsChange: (traceIds: string[]) => void;
        hasMoreObservations: boolean;
        isLoadingMoreObservations: boolean;
        observationLoadError: boolean;
        onLoadMoreObservations: () => void;
        onViewportUnderfilled?: () => void;
        filterControls?: ModernSessionSidebarFilterControls;
        onFilterObservationByName?: (
          name: string,
          operator: "any of" | "none of",
        ) => void;
      }
  ) & {
    activeFilterCount?: number;
    observationLayout?: "flat" | "grouped";
  },
) {
  const traces = props.state === "loaded" ? props.traces : EMPTY_TRACES;
  const activeTraceId =
    props.state === "loaded" ? props.activeTraceId : undefined;
  const listRef = useRef<HTMLDivElement>(null);
  const isSidebarPointerDownRef = useRef(false);
  const autoFollowPausedUntilRef = useRef(0);

  const virtualizer = useVirtualizer({
    count: traces.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => 160,
    overscan: OBSERVATION_LIST_OVERSCAN,
    getItemKey: (index) => traces[index]?.trace.id ?? index,
    onChange: (instance) => {
      if (props.state !== "loaded") return;

      props.onVisibleTraceIdsChange(
        instance.getVirtualItems().flatMap((virtualItem) => {
          const traceId = traces[virtualItem.index]?.trace.id;
          return traceId ? [traceId] : [];
        }),
      );

      const scrollElement = instance.scrollElement;
      if (
        props.onViewportUnderfilled &&
        props.hasMoreObservations &&
        !props.isLoadingMoreObservations &&
        scrollElement &&
        instance.getTotalSize() <= scrollElement.clientHeight
      ) {
        props.onViewportUnderfilled();
      }
    },
  });
  const activeTraceIndex = activeTraceId
    ? traces.findIndex(({ trace }) => trace.id === activeTraceId)
    : -1;
  const virtualItems = virtualizer.getVirtualItems();
  const setListElement = useCallback(
    (element: HTMLDivElement | null) => {
      listRef.current = element;
      if (
        !element ||
        activeTraceIndex === -1 ||
        isSidebarPointerDownRef.current ||
        Date.now() < autoFollowPausedUntilRef.current
      ) {
        return;
      }

      // `auto` moves the minimum distance and does nothing while the row is visible.
      virtualizer.scrollToIndex(activeTraceIndex, { align: "auto" });
    },
    [activeTraceIndex, virtualizer],
  );

  const handleTransientSidebarScroll = () => {
    autoFollowPausedUntilRef.current = Date.now() + SIDEBAR_AUTO_FOLLOW_IDLE_MS;
  };

  const handleSidebarScroll = (event: React.UIEvent<HTMLDivElement>) => {
    const { clientHeight, scrollTop } = event.currentTarget;
    const viewportBottom = scrollTop + clientHeight;
    const visibleTurn = virtualItems.findLast(
      (virtualItem) => virtualItem.start < viewportBottom,
    );
    const loadMoreThreshold = visibleTurn
      ? Math.min(240, visibleTurn.size / 4)
      : 0;
    if (
      props.state === "loaded" &&
      props.hasMoreObservations &&
      !props.isLoadingMoreObservations &&
      visibleTurn &&
      viewportBottom >= visibleTurn.end - loadMoreThreshold
    ) {
      props.onLoadMoreObservations();
    }
  };

  const handleSidebarPointerDown = () => {
    isSidebarPointerDownRef.current = true;
  };

  const handleSidebarPointerEnd = () => {
    isSidebarPointerDownRef.current = false;
    handleTransientSidebarScroll();
  };

  if (props.state === "loading") {
    if (props.observationLayout === "flat") {
      return (
        <SessionSidebar
          label="Session observations"
          isLoading
          search={{ search: "", disabled: true, onSearchChange: () => {} }}
        />
      );
    }
    return (
      <div
        role="complementary"
        aria-label="Session observations"
        aria-busy="true"
        className="bg-background session-review-stack:border-r-0 session-review-stack:border-b relative flex h-full min-h-0 flex-col border-r"
      >
        <div className="flex shrink-0 items-center border-b px-2 py-2.5">
          <div className="bg-muted h-7 flex-1 animate-pulse rounded-sm" />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2 px-1 pt-0.5 pb-4">
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className="flex flex-col gap-2 rounded-sm border border-transparent p-2"
            >
              <div className="flex items-center gap-2">
                <div className="bg-muted h-4 w-4 animate-pulse rounded-sm" />
                <div className="bg-muted h-3 flex-1 animate-pulse rounded-sm" />
                <div className="bg-muted h-4 w-4 animate-pulse rounded-sm" />
              </div>
              <div className="bg-muted h-2.5 w-3/4 animate-pulse rounded-sm" />
              <div className="bg-muted h-2.5 w-1/2 animate-pulse rounded-sm" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const {
    filterControls,
    search,
    onSearchChange,
    expandedTraceIds,
    onToggleTraceExpanded,
    onFilterObservationByName,
    onSelect,
  } = props;
  const handleSearchChange = (nextSearch: string) => {
    virtualizer.scrollToOffset(0);
    onSearchChange(nextSearch);
  };
  const showFilterSummary = Boolean(
    (filterControls?.activeFilterCount ?? 0) > 0 ||
    filterControls?.activeViewName ||
    filterControls?.selectedViewId,
  );
  const filterSummaryLabel = filterControls?.activeViewName
    ? `View: ${filterControls.activeViewName}`
    : `${filterControls?.activeFilterCount ?? 0} active filter${filterControls?.activeFilterCount === 1 ? "" : "s"}`;
  const activeFilterQuery = filterStateToQueryText(
    filterControls?.activeFilters ?? [],
  );
  const hasFilterRepresentation = Boolean(
    activeFilterQuery.text || activeFilterQuery.skippedFilters.length > 0,
  );
  const activeFilterCount =
    props.activeFilterCount ?? filterControls?.activeFilterCount ?? 0;
  const sidebarSearch =
    props.observationLayout === "flat"
      ? { search, onSearchChange: handleSearchChange }
      : undefined;
  const emptyListMessage = (() => {
    if (props.isLoadingMoreObservations) return "Loading observations...";
    if (props.observationLoadError) return "Failed to load observations";
    if (props.observationLayout === "flat") return "No matching observations";
    if (search) return "No matching turns";
    return "No turns";
  })();

  return (
    <SessionSidebar label="Session observations" search={sidebarSearch}>
      {props.observationLayout !== "flat" && (
        <div className="shrink-0 border-b">
          <div className="flex items-center gap-1 px-2 py-2.5">
            <div className="relative min-w-0 flex-1">
              <Search
                size="base"
                color="tertiary"
                __rawClassName="absolute top-1/2 left-2 -translate-y-1/2"
              />
              <Input
                value={search}
                onChange={(event) => handleSearchChange(event.target.value)}
                aria-label="Search turns and observations"
                placeholder="Search turns and observations"
                className="h-7 rounded-sm bg-transparent pl-7 font-mono text-xs"
              />
            </div>
            {filterControls && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    id={SESSION_DETAIL_VIEW_TRIGGER_ID}
                    type="button"
                    variant="outline"
                    size="icon"
                    className="relative h-7 w-7 shrink-0 rounded-sm"
                    aria-label="Filter observations"
                  >
                    <ListFilter size="base" color="default" />
                  </Button>
                </DropdownMenuTrigger>
                <ModernSessionViewDropdownMenu controls={filterControls} />
              </DropdownMenu>
            )}
          </div>
          {filterControls && showFilterSummary ? (
            <div className="border-t px-2 py-2.5">
              <div className="border-border/80 bg-muted/30 grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1.5 rounded-md border py-2 pr-1 pl-2.5">
                <FilterSummaryTooltip label={filterSummaryLabel}>
                  {hasFilterRepresentation ? (
                    <div className="flex flex-wrap gap-1">
                      {activeFilterQuery.text ? (
                        <span className="min-w-0 font-mono text-xs leading-6">
                          <QueryTokens
                            value={activeFilterQuery.text}
                            tokens={deriveQueryTokens({
                              draft: activeFilterQuery.text,
                              showDiagnostics: false,
                              registry: EVENTS_FIELD_REGISTRY,
                              scoreTypes: undefined,
                              fieldReason: undefined,
                              freeTextReason: undefined,
                            })}
                          />
                        </span>
                      ) : null}
                      <FilterSummary
                        filterState={activeFilterQuery.skippedFilters}
                      />
                    </div>
                  ) : (
                    <span className="text-muted-foreground text-xs">
                      No filters
                    </span>
                  )}
                </FilterSummaryTooltip>
                <div className="flex shrink-0 items-center">
                  {!filterControls.activeViewName ? (
                    <Tooltip label="Save as view">
                      {({ getTriggerProps }) => (
                        <Button
                          {...getTriggerProps()}
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          className="text-muted-foreground hover:text-foreground h-5 w-5"
                          aria-label="Save filters as view"
                          onClick={filterControls.onOpenFilterDialog}
                        >
                          <Save size="sm" color="default" />
                        </Button>
                      )}
                    </Tooltip>
                  ) : null}
                  <Tooltip label="Edit filters">
                    {({ getTriggerProps }) => (
                      <Button
                        {...getTriggerProps()}
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="text-muted-foreground hover:text-foreground h-5 w-5"
                        aria-label="Edit filters"
                        onClick={filterControls.onOpenFilterDialog}
                      >
                        <Pencil size="sm" color="default" />
                      </Button>
                    )}
                  </Tooltip>
                  <Tooltip label="Clear filters">
                    {({ getTriggerProps }) => (
                      <Button
                        {...getTriggerProps()}
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        className="text-muted-foreground hover:text-foreground h-5 w-5"
                        aria-label="Clear filters"
                        onClick={filterControls.onClearFilters}
                      >
                        <X size="sm" color="default" />
                      </Button>
                    )}
                  </Tooltip>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}
      <div
        ref={setListElement}
        role="region"
        aria-label={
          props.observationLayout === "flat"
            ? "Session observations"
            : "Session turns"
        }
        className={
          props.observationLayout === "flat"
            ? "min-h-0 flex-1 overflow-y-auto px-4 pt-0.5 pb-4"
            : "min-h-0 flex-1 overflow-y-auto pt-0.5 pb-4"
        }
        onWheel={handleTransientSidebarScroll}
        onTouchMove={handleTransientSidebarScroll}
        onScroll={handleSidebarScroll}
        onPointerDown={handleSidebarPointerDown}
        onPointerUp={handleSidebarPointerEnd}
        onPointerCancel={handleSidebarPointerEnd}
        onPointerLeave={handleSidebarPointerEnd}
      >
        {traces.length === 0 ? (
          <div className="text-muted-foreground px-3 py-6 text-center text-xs">
            {emptyListMessage}
          </div>
        ) : (
          <div
            style={{
              height: `${virtualizer.getTotalSize()}px`,
              position: "relative",
              width: "100%",
            }}
          >
            {virtualItems.map((virtualItem) => {
              const sidebarTrace = traces[virtualItem.index];
              if (!sidebarTrace) return null;
              const { trace } = sidebarTrace;
              const isCollapsed = !expandedTraceIds.has(trace.id);
              const gap = sidebarTrace.idleGapSeconds;
              return (
                <SessionVirtualizedRow
                  key={virtualItem.key}
                  itemKey={String(virtualItem.key)}
                  measurementKey={`${String(virtualItem.key)}:${isCollapsed}:${search}`}
                  source="modern"
                  virtualItem={virtualItem}
                  virtualizer={virtualizer}
                >
                  {props.observationLayout !== "flat" &&
                  search.trim() === "" &&
                  gap !== null &&
                  gap !== undefined &&
                  gap >= IDLE_GAP_THRESHOLD_SECONDS ? (
                    <div className="my-0.5 mb-2 flex items-center bg-[repeating-linear-gradient(315deg,hsl(var(--foreground)/0.07)_0_1px,transparent_1px_5px)] px-3 py-[5px]">
                      <span className="text-muted-foreground font-mono text-[11px] whitespace-nowrap">
                        +{formatIdleGap(gap)} idle
                      </span>
                    </div>
                  ) : null}
                  <div
                    className={
                      props.observationLayout === "flat" ? "pb-2" : "px-1 pb-2"
                    }
                  >
                    {props.observationLayout === "flat" && (
                      <SessionSidebarTraceCard
                        isPeeked={trace.id === props.peekTraceId}
                        title={trace.name ?? "Trace"}
                        isActive={trace.id === activeTraceId}
                        number={sidebarTrace.turnNumber}
                        onSelect={() => onSelect(sidebarTrace.turnNumber - 1)}
                      >
                        <div className="mt-2">
                          {sidebarTrace.observations?.length === 0 && (
                            <ObservationListRows
                              state={
                                sidebarTrace.hasMatchingTraceLevelIO
                                  ? { type: "trace-io-only" }
                                  : {
                                      type: "empty",
                                      hasFilters:
                                        search.trim() !== "" ||
                                        activeFilterCount > 0,
                                    }
                              }
                            />
                          )}
                          {sidebarTrace.observations &&
                            sidebarTrace.observations.length > 0 && (
                              <ObservationListRows
                                state={{
                                  type: "loaded",
                                  rows: sidebarTrace.observations,
                                }}
                                onSelectObservation={(observationId) =>
                                  onSelect(
                                    sidebarTrace.turnNumber - 1,
                                    observationId,
                                  )
                                }
                                onFilterObservationByName={
                                  onFilterObservationByName
                                }
                              />
                            )}
                          {sidebarTrace.observations === null && (
                            <ObservationListRows state={{ type: "error" }} />
                          )}
                          {sidebarTrace.observations === undefined && (
                            <ObservationListRows state={{ type: "loading" }} />
                          )}
                        </div>
                      </SessionSidebarTraceCard>
                    )}
                    {props.observationLayout !== "flat" && (
                      <TurnCard
                        sidebarTrace={sidebarTrace}
                        selectIndex={sidebarTrace.turnNumber - 1}
                        isActive={trace.id === activeTraceId}
                        isCollapsed={isCollapsed}
                        onToggleCollapse={onToggleTraceExpanded}
                        onSelect={onSelect}
                        hasFilters={
                          search.trim() !== "" ||
                          (filterControls?.activeFilterCount ?? 0) > 0
                        }
                        onFilterObservationByName={onFilterObservationByName}
                      />
                    )}
                  </div>
                </SessionVirtualizedRow>
              );
            })}
          </div>
        )}
      </div>
    </SessionSidebar>
  );
}
