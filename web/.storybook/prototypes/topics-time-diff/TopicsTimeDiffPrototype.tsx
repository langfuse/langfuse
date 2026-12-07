import { useEffect, useState } from "react";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import {
  CLUSTERING_RUNS,
  type ComparePreset,
  type GrowthFilter,
  ITERATION_META,
  type PrototypeIteration,
  type TopicSortKey,
  type ViewMode,
  evaluateTopicsForRun,
  getVisibleRuns,
  resolveBaselineRun,
  sortEvaluatedTopics,
} from "./time-series-fixture";
import { TopicsDiffControlBar } from "./TopicsDiffControlBar";
import { TopicsTimeDiffScatter } from "./TopicsTimeDiffScatter";
import { TopicsTimeDiffTraceHeader } from "./TopicsTimeDiffTraceHeader";
import { TopicsTimeDiffTreemap } from "./TopicsTimeDiffTreemap";
import { TopicsTimeSliderBar } from "./TopicsTimeSliderBar";

export type TopicsTimeDiffPrototypeProps = {
  initialIteration?: PrototypeIteration;
  initialView?: ViewMode;
  initialComparePreset?: ComparePreset;
  initialShowDiff?: boolean;
  initialCustomDate?: string;
  initialGrowthFilter?: GrowthFilter;
  initialSortBy?: TopicSortKey;
  initialTimeMachineActive?: boolean;
  initialIncludeOnline?: boolean;
  initialRunIndex?: number;
  initialSelectedTopicId?: string | null;
  initialGrowthHoverOpen?: boolean;
  initialDisappearedHoverOpen?: boolean;
  initialCompareMenuOpen?: boolean;
  showIterationBar?: boolean;
};

export function TopicsTimeDiffPrototype({
  initialIteration = "v1-morphing-bar",
  initialView = "treemap",
  initialComparePreset = "7d",
  initialShowDiff,
  initialCustomDate = "2026-12-02",
  initialGrowthFilter = "all",
  initialSortBy = "volume",
  initialTimeMachineActive = false,
  initialIncludeOnline = true,
  initialRunIndex,
  initialSelectedTopicId = "stale-rag-kb",
  initialGrowthHoverOpen = false,
  initialDisappearedHoverOpen = false,
  initialCompareMenuOpen = false,
  showIterationBar = true,
}: TopicsTimeDiffPrototypeProps) {
  const [iteration, setIteration] =
    useState<PrototypeIteration>(initialIteration);
  const [viewMode, setViewMode] = useState<ViewMode>(initialView);
  const [comparePreset, setComparePreset] =
    useState<ComparePreset>(initialComparePreset);
  const [showDiff, setShowDiff] = useState(
    initialShowDiff ?? initialIteration !== "v3-quiet-opt-in",
  );
  const [customDate, setCustomDate] = useState(initialCustomDate);
  const [growthFilter, setGrowthFilter] =
    useState<GrowthFilter>(initialGrowthFilter);
  const [sortBy, setSortBy] = useState<TopicSortKey>(initialSortBy);
  const [showUnassigned, setShowUnassigned] = useState(true);
  const [timeMachineActive, setTimeMachineActive] = useState(
    initialTimeMachineActive,
  );
  const [includeOnlineRuns, setIncludeOnlineRuns] =
    useState(initialIncludeOnline);

  const visibleRuns = getVisibleRuns(includeOnlineRuns);
  const defaultRunIdx =
    initialRunIndex !== undefined
      ? Math.min(initialRunIndex, visibleRuns.length - 1)
      : visibleRuns.length - 1;
  const [activeRunId, setActiveRunId] = useState(
    visibleRuns[defaultRunIdx]?.id ??
      CLUSTERING_RUNS[CLUSTERING_RUNS.length - 1]!.id,
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(
    initialSelectedTopicId,
  );

  const activeRunIndex = Math.max(
    0,
    visibleRuns.findIndex((run) => run.id === activeRunId),
  );
  const activeRun =
    visibleRuns[activeRunIndex] ?? visibleRuns[visibleRuns.length - 1]!;

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setActiveRunId((currentId) => {
        const idx = visibleRuns.findIndex((r) => r.id === currentId);
        const nextIdx = idx < 0 || idx >= visibleRuns.length - 1 ? 0 : idx + 1;
        return visibleRuns[nextIdx]!.id;
      });
    }, 1100);
    return () => window.clearInterval(timer);
  }, [isPlaying, visibleRuns]);

  const baselineRun = resolveBaselineRun(
    activeRun,
    comparePreset,
    customDate,
    CLUSTERING_RUNS,
  );

  const { activeTopics, disappearedTopics, totalCount } = evaluateTopicsForRun(
    activeRun,
    baselineRun,
    visibleRuns,
    showUnassigned,
  );

  const sortedTopics = sortEvaluatedTopics(activeTopics, sortBy);
  const topMovers = sortEvaluatedTopics(
    activeTopics,
    showDiff && baselineRun ? "growth_desc" : "volume",
  );

  const selectedEntry =
    sortedTopics.find((entry) => entry.topic.id === selectedTopicId) ?? null;

  const newCount = activeTopics.filter(
    (e) => e.status === "new" || e.status === "split",
  ).length;
  const growingCount = activeTopics.filter(
    (e) => e.status === "growing",
  ).length;
  const shrinkingCount = activeTopics.filter(
    (e) => e.status === "shrinking",
  ).length;

  const iterationInfo =
    ITERATION_META.find((item) => item.id === iteration) ?? ITERATION_META[0]!;

  function handleSelectIteration(next: PrototypeIteration) {
    setIteration(next);
    setIsPlaying(false);
    if (next === "v3-quiet-opt-in") {
      setShowDiff(false);
      setTimeMachineActive(false);
      setGrowthFilter("all");
    } else {
      setShowDiff(true);
    }
  }

  function handleToggleIncludeOnline(checked: boolean) {
    setIncludeOnlineRuns(checked);
    const nextRuns = getVisibleRuns(checked);
    if (!nextRuns.some((r) => r.id === activeRunId)) {
      setActiveRunId(nextRuns[nextRuns.length - 1]!.id);
    }
  }

  function handleJumpToRunId(runId: string) {
    setIsPlaying(false);
    setActiveRunId(runId);
  }

  function handleJumpToDisappearedRun(runId: string, topicId: string) {
    setIsPlaying(false);
    setActiveRunId(runId);
    setSelectedTopicId(topicId);
    setTimeMachineActive(true);
  }

  const showBottomScrubber =
    timeMachineActive && iteration !== "v1-morphing-bar";

  return (
    <div className="bg-background text-foreground flex h-screen min-h-[760px] w-full flex-col overflow-hidden">
      {/* 3-iteration PoC comparison switcher */}
      {showIterationBar && (
        <div className="bg-muted/40 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge color="inverted" size="sm" text="PoC iterations" />
            <div className="flex flex-wrap items-center gap-1">
              {ITERATION_META.map((item) => (
                <Button
                  key={item.id}
                  text={item.shortLabel}
                  size="sm"
                  variant={iteration === item.id ? "primary" : "outline"}
                  aria-pressed={iteration === item.id}
                  onClick={() => handleSelectIteration(item.id)}
                />
              ))}
            </div>
          </div>
          <span className="text-muted-foreground text-xs">
            {iterationInfo.description}
          </span>
        </div>
      )}

      {/* Header + clean Facet row + dedicated Diff/Time-machine bar underneath */}
      <header className="flex shrink-0 flex-col border-b">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-base font-bold">Topics</h1>
            <Badge
              color="outline"
              size="sm"
              text="Production support & coding agent"
            />
            <span className="text-muted-foreground font-mono text-xs">
              Showing {activeRun.fullLabel}
            </span>
          </div>
          <span className="text-muted-foreground font-mono text-xs">
            {activeTopics.length} clusters · {totalCount.toLocaleString()}{" "}
            traces
          </span>
        </div>

        {/* Row 1: Clean Facet + Visualize row (no diff clutter here!) */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-xs">Analyze</span>
              <Tabs value="issues" onValueChange={() => {}}>
                <Tabs.List variant="inset" size="sm">
                  <Tabs.Trigger value="issues" label="Issues" />
                  <Tabs.Trigger value="intent" label="User intent" />
                </Tabs.List>
              </Tabs>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-xs">
                Visualize as
              </span>
              <Tabs
                value={viewMode}
                onValueChange={(value) => setViewMode(value as ViewMode)}
              >
                <Tabs.List variant="inset" size="sm">
                  <Tabs.Trigger value="treemap" label="Treemap" />
                  <Tabs.Trigger value="scatter" label="Scatter" />
                </Tabs.List>
              </Tabs>
            </div>
          </div>

          <label className="flex cursor-pointer items-center gap-2 text-xs">
            <Switch
              size="sm"
              checked={showUnassigned}
              onCheckedChange={setShowUnassigned}
              aria-label="Show unassigned traces"
            />
            <span className="text-muted-foreground">Unassigned</span>
          </label>
        </div>

        {/* Row 2: Dedicated horizontal bar under facets for Compare to + New/Growing/Shrinking/Disappeared + Time machine */}
        <TopicsDiffControlBar
          iteration={iteration}
          comparePreset={comparePreset}
          customDate={customDate}
          baselineRun={baselineRun}
          showDiff={showDiff}
          growthFilter={growthFilter}
          sortBy={sortBy}
          totalTopicsCount={activeTopics.length}
          newCount={newCount}
          growingCount={growingCount}
          shrinkingCount={shrinkingCount}
          disappearedTopics={disappearedTopics}
          timeMachineActive={timeMachineActive}
          runs={visibleRuns}
          activeRunIndex={activeRunIndex}
          includeOnlineRuns={includeOnlineRuns}
          isPlaying={isPlaying}
          initialDisappearedHoverOpen={initialDisappearedHoverOpen}
          initialCompareMenuOpen={initialCompareMenuOpen}
          onSelectComparePreset={setComparePreset}
          onChangeCustomDate={setCustomDate}
          onToggleShowDiff={(next) => {
            setShowDiff(next);
            if (!next) setGrowthFilter("all");
          }}
          onChangeGrowthFilter={setGrowthFilter}
          onChangeSortBy={setSortBy}
          onToggleTimeMachine={() => {
            setIsPlaying(false);
            setTimeMachineActive((prev) => !prev);
          }}
          onSelectRunIndex={(index) => {
            setIsPlaying(false);
            const run = visibleRuns[index];
            if (run) setActiveRunId(run.id);
          }}
          onToggleIncludeOnline={handleToggleIncludeOnline}
          onTogglePlay={() => setIsPlaying((prev) => !prev)}
          onJumpToDisappearedRun={handleJumpToDisappearedRun}
        />
      </header>

      {/* Main split workspace */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div className="flex min-h-0 min-w-0 flex-[1.5] flex-col overflow-hidden border-r">
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {viewMode === "treemap" ? (
              <TopicsTimeDiffTreemap
                topics={sortedTopics}
                activeRun={activeRun}
                baselineRun={baselineRun}
                showDiff={showDiff}
                totalCount={totalCount}
                showUnassigned={showUnassigned}
                growthFilter={growthFilter}
                selectedTopicId={selectedTopicId}
                onSelectTopic={setSelectedTopicId}
              />
            ) : (
              <TopicsTimeDiffScatter
                topics={sortedTopics}
                activeRun={activeRun}
                baselineRun={baselineRun}
                showDiff={showDiff}
                totalCount={totalCount}
                showUnassigned={showUnassigned}
                growthFilter={growthFilter}
                sortBy={sortBy}
                selectedTopicId={selectedTopicId}
                onSelectTopic={setSelectedTopicId}
                onChangeSort={setSortBy}
              />
            )}
          </div>

          {showBottomScrubber && (
            <TopicsTimeSliderBar
              runs={visibleRuns}
              activeRunIndex={activeRunIndex}
              baselineRunId={baselineRun?.id ?? null}
              includeOnlineRuns={includeOnlineRuns}
              isPlaying={isPlaying}
              clusterCount={activeTopics.length}
              totalTraces={totalCount}
              onSelectRunIndex={(index) => {
                setIsPlaying(false);
                const run = visibleRuns[index];
                if (run) setActiveRunId(run.id);
              }}
              onToggleIncludeOnline={handleToggleIncludeOnline}
              onTogglePlay={() => setIsPlaying((prev) => !prev)}
            />
          )}
        </div>

        <div className="flex min-h-0 w-[400px] shrink-0 flex-col overflow-hidden">
          <TopicsTimeDiffTraceHeader
            selected={selectedEntry}
            activeRun={activeRun}
            baselineRun={baselineRun}
            showDiff={showDiff}
            viewMode={viewMode}
            topMovers={topMovers}
            initialGrowthHoverOpen={initialGrowthHoverOpen}
            onSelectTopicId={setSelectedTopicId}
            onJumpToRunId={handleJumpToRunId}
            onClearSelection={() => setSelectedTopicId(null)}
          />
        </div>
      </div>
    </div>
  );
}
