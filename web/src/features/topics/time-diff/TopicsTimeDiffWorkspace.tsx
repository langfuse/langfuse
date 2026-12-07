import { useMemo, useState } from "react";
import { GitCompareArrows } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { type DataTablePeekViewProps } from "@/src/components/table/peek";
import { type Facet, type UseTopicTraces } from "../facet-topics";
import { facetWithoutUnassigned } from "../prepare-topic-display";
import { TopicsEmptyState } from "../TopicsEmptyState";
import { TopicsFacetTabs } from "../TopicsFacetTabs";
import {
  type TopicsResultsView,
  TopicsResultsViewSelect,
} from "../TopicsResultsViewSelect";
import { TopicTreemapView } from "../TopicTreemapView";
import { type MapData } from "../scatter/prepare-topic-map";
import { type TimeRange } from "@/src/utils/date-range-utils";
import { TopicsDiffBar } from "./TopicsDiffBar";
import { TopicsScatterDiffView } from "./TopicsScatterDiffView";
import { TopicsTimeMachineScrubber } from "./TopicsTimeMachineScrubber";
import {
  diffTopicRuns,
  facetAtRun,
  matchesDiffFilter,
  resolveBaselineRun,
  runAt,
  type TopicDiffFilter,
  type TopicDiffSort,
  type TopicRunHistory,
} from "./topic-run-diff";

export type TopicsTimeDiffFacet = {
  facet: Facet;
  history: TopicRunHistory;
  mapData: MapData;
};

type TopicsTimeDiffWorkspaceProps = {
  projectId: string;
  facets: readonly TopicsTimeDiffFacet[];
  /**
   * Where the time machine goes: `morph` swaps the diff bar for the scrubber in
   * place; `dock` keeps the bar and docks the scrubber below the results.
   */
  timeMachineLayout: "morph" | "dock";
  /** A "Show what changed" button in the facet row shows the diff bar; otherwise the bar is always there. */
  diffToggleInFacetRow?: boolean;
  peekView: DataTablePeekViewProps;
  useTraces: UseTopicTraces;
  initialView?: TopicsResultsView;
  initialShowDiff?: boolean;
  initialTimeMachine?: boolean;
};

const ALL_FILTERS: TopicDiffFilter[] = ["all", "new", "growing", "shrinking"];

/** The Topics results with run comparison: facet row, diff bar, and the treemap or scatter. */
export function TopicsTimeDiffWorkspace({
  projectId,
  facets,
  timeMachineLayout,
  diffToggleInFacetRow = false,
  peekView,
  useTraces,
  initialView = "treemap",
  initialShowDiff = true,
  initialTimeMachine = false,
}: TopicsTimeDiffWorkspaceProps) {
  const [facetId, setFacetId] = useState(facets[0]?.facet.facetId);
  const [view, setView] = useState<TopicsResultsView>(initialView);
  const [showUnassigned, setShowUnassigned] = useState(true);
  const [compareTo, setCompareTo] = useState<TimeRange>({
    range: "last7Days",
  });
  const [showDiff, setShowDiff] = useState(initialShowDiff);
  const [filter, setFilter] = useState<TopicDiffFilter>("all");
  const [sort, setSort] = useState<TopicDiffSort>("volume");
  const [timeMachine, setTimeMachine] = useState(initialTimeMachine);
  /** Null follows the comparison: the latest run, or a custom range's last run. */
  const [pickedRunId, setPickedRunId] = useState<string | null>(null);
  const current =
    facets.find((entry) => entry.facet.facetId === facetId) ?? facets[0];
  const runs = current?.history.runs ?? [];
  const picked = current?.history.runs.find((run) => run.id === pickedRunId);
  const activeAt =
    picked?.startedAt ?? ("to" in compareTo ? compareTo.to : null);
  const activeRun = activeAt
    ? (runAt(runs, activeAt) ?? undefined)
    : runs.at(-1);
  const latestRun = runs.at(-1);
  const baselineRun = activeRun
    ? resolveBaselineRun(runs, activeRun.id, compareTo)
    : null;
  const comparison =
    current && activeRun && baselineRun
      ? diffTopicRuns(current.history, runs, activeRun.id, baselineRun.id)
      : null;
  const diffs = new Map(
    comparison?.topics.map((entry) => [entry.topicId, entry]) ?? [],
  );
  const runFacet =
    current && activeRun
      ? facetAtRun(current.facet, current.history, activeRun)
      : undefined;
  // The map drops clusters the run did not have; a stable key keeps its camera while scrubbing.
  const presentKey = runFacet?.topics.map((topic) => topic.id).join("\n");
  const mapData = current?.mapData;
  const runMap = useMemo(() => {
    if (!mapData || presentKey === undefined) return undefined;
    const present = new Set(presentKey.split("\n"));
    return {
      ...mapData,
      points: mapData.points.filter(
        (point) => point.topicId === null || present.has(point.topicId),
      ),
    };
  }, [mapData, presentKey]);
  if (!current || !activeRun || !runFacet || !runMap)
    return <TopicsEmptyState />;
  const shownFacet = showUnassigned
    ? runFacet
    : facetWithoutUnassigned(runFacet);
  const filterCounts = Object.fromEntries(
    ALL_FILTERS.map((option) => [
      option,
      comparison?.topics.filter((diff) => matchesDiffFilter(diff, option))
        .length ?? 0,
    ]),
  ) as Record<TopicDiffFilter, number>;
  function selectRun(runId: string) {
    setPickedRunId(runId);
    setTimeMachine(true);
  }
  function changeTimeMachine(next: boolean) {
    setTimeMachine(next);
    // Comparing again starts from the latest run.
    if (!next) setPickedRunId(null);
  }
  const diff =
    showDiff && baselineRun && comparison
      ? {
          topics: diffs,
          matching:
            filter === "all"
              ? null
              : new Set(
                  comparison.topics
                    .filter((entry) => matchesDiffFilter(entry, filter))
                    .map((entry) => entry.topicId),
                ),
          activeRunId: activeRun.id,
          baselineRun,
          sort,
          onSelectRun: selectRun,
        }
      : undefined;
  const scrubber = (placement: "inline" | "docked") => (
    <TopicsTimeMachineScrubber
      runs={runs}
      activeRun={activeRun}
      onActiveRunChange={setPickedRunId}
      onExit={() => changeTimeMachine(false)}
      placement={placement}
    />
  );
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b px-4 py-2">
        <span className="text-muted-foreground flex shrink-0 items-center gap-2.5 text-sm whitespace-nowrap">
          Analyze
          <TopicsFacetTabs
            facets={facets.map((entry) => entry.facet)}
            selectedFacet={current.facet.facetId}
            onSelectFacet={setFacetId}
          />
        </span>
        <span className="text-muted-foreground flex shrink-0 items-center gap-2 text-sm whitespace-nowrap">
          Visualize as
          <TopicsResultsViewSelect value={view} onValueChange={setView} />
        </span>
        {diffToggleInFacetRow && (
          <Button
            text={showDiff ? "Hide what changed" : "Show what changed"}
            icon={GitCompareArrows}
            variant={showDiff ? "secondary" : "outline"}
            size="sm"
            aria-pressed={showDiff}
            disabled={baselineRun === null}
            onClick={() => {
              setShowDiff(!showDiff);
              if (showDiff) changeTimeMachine(false);
            }}
          />
        )}
        <label className="text-muted-foreground ml-auto flex shrink-0 items-center gap-2 text-sm whitespace-nowrap">
          <Switch
            size="sm"
            checked={showUnassigned}
            onCheckedChange={setShowUnassigned}
          />
          Unassigned
        </label>
      </div>
      {(!diffToggleInFacetRow || showDiff) && (
        <TopicsDiffBar
          compareTo={compareTo}
          onCompareToChange={setCompareTo}
          baselineRun={baselineRun}
          activeRun={activeRun}
          showDiff={showDiff}
          onShowDiffChange={diffToggleInFacetRow ? undefined : setShowDiff}
          filter={filter}
          onFilterChange={setFilter}
          filterCounts={filterCounts}
          disappeared={comparison?.disappeared ?? []}
          sort={sort}
          onSortChange={setSort}
          onSelectRun={selectRun}
          timeMachine={timeMachine}
          onTimeMachineChange={changeTimeMachine}
          onBackToLatest={
            latestRun && activeRun.id !== latestRun.id
              ? () => setPickedRunId(latestRun.id)
              : undefined
          }
          replacement={
            timeMachine && timeMachineLayout === "morph"
              ? scrubber("inline")
              : undefined
          }
        />
      )}
      <div className="flex min-h-0 flex-1 flex-col">
        {view === "treemap" ? (
          <TopicTreemapView
            projectId={projectId}
            facet={shownFacet}
            peekView={peekView}
            useTraces={useTraces}
            showUnassigned={showUnassigned}
            diff={diff}
          />
        ) : (
          <TopicsScatterDiffView
            projectId={projectId}
            facet={shownFacet}
            mapData={runMap}
            peekView={peekView}
            useTraces={useTraces}
            diff={diff}
          />
        )}
      </div>
      {timeMachine && timeMachineLayout === "dock" && scrubber("docked")}
    </div>
  );
}
