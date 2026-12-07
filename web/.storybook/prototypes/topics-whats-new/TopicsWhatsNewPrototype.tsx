import { useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronRight,
  GitFork,
  GitMerge,
  PanelLeft,
  SlidersHorizontal,
  Sparkles,
  X,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import {
  scatterSwatchColor,
  treemapSwatchColor,
} from "@/src/features/topics/topic-map-colors";
import { cn } from "@/src/utils/tailwind";
import {
  BASELINE_META,
  type BaselineKey,
  type ChangeFilter,
  type FacetKey,
  PROTOTYPE_FACETS,
  type PrototypeTopic,
  type TopicDeltaMetrics,
  formatTopicSummaryForBaseline,
  UX_VERSIONS,
  type UxVersion,
  type ViewMode,
  getChangeSummaryCounts,
  getFacetTotals,
  getTopicDelta,
  isChangedCategory,
} from "./fixture";
import { TopicsChangeInspector } from "./TopicsChangeInspector";
import { TopicsWhatsNewScatter } from "./TopicsWhatsNewScatter";
import { TopicsWhatsNewTreemap } from "./TopicsWhatsNewTreemap";

export type TopicsWhatsNewPrototypeProps = {
  initialVersion?: UxVersion;
  initialView?: ViewMode;
  initialFacet?: FacetKey;
  initialBaseline?: BaselineKey;
  initialHighlightChanges?: boolean;
  initialBriefOpen?: boolean;
  showVersionBar?: boolean;
};

export function TopicsWhatsNewPrototype({
  initialVersion = "v4-recommended",
  initialView = "treemap",
  initialFacet = "issues",
  initialBaseline = "yesterday",
  initialHighlightChanges = false,
  initialBriefOpen = false,
  showVersionBar = true,
}: TopicsWhatsNewPrototypeProps) {
  const [version, setVersion] = useState<UxVersion>(initialVersion);
  const [viewMode, setViewMode] = useState<ViewMode>(initialView);
  const [facetKey, setFacetKey] = useState<FacetKey>(initialFacet);
  const [baseline, setBaseline] = useState<BaselineKey>(initialBaseline);
  const [showUnassigned, setShowUnassigned] = useState(true);
  const [highlightChanges, setHighlightChanges] = useState(
    initialVersion === "v1-diff-overlay" ? true : initialHighlightChanges,
  );
  const [activeFilter, setActiveFilter] = useState<ChangeFilter>("all");
  const [selectedTopicId, setSelectedTopicId] = useState<string | null>(
    "oauth-sso-loop",
  );
  const [selectedDroppedId, setSelectedDroppedId] = useState<string | null>(
    null,
  );
  const [hoveredTopicId, setHoveredTopicId] = useState<string | null>(null);
  const [briefDrawerOpen, setBriefDrawerOpen] = useState(initialBriefOpen);
  const [railCollapsed, setRailCollapsed] = useState(false);

  const facet = PROTOTYPE_FACETS[facetKey];
  const baselineMeta = BASELINE_META[baseline];
  const { todayTotal, baselineTotal } = getFacetTotals(
    facet,
    baseline,
    showUnassigned,
  );
  const summary = getChangeSummaryCounts(facet, baseline, showUnassigned);

  const topicEntries = facet.topics.map((topic) => ({
    topic,
    delta: getTopicDelta(topic, baseline, todayTotal, baselineTotal),
  }));

  const changedEntries = topicEntries
    .filter(({ delta }) => isChangedCategory(delta.category))
    .sort((a, b) => rankMover(a.delta) - rankMover(b.delta));

  const selectedTopic =
    facet.topics.find((t) => t.id === selectedTopicId) ?? null;
  const selectedDelta = selectedTopic
    ? getTopicDelta(selectedTopic, baseline, todayTotal, baselineTotal)
    : null;
  const selectedDropped =
    facet.dropped.find((d) => d.id === selectedDroppedId) ?? null;

  const activeVersionMeta =
    UX_VERSIONS.find((v) => v.id === version) ?? UX_VERSIONS[3]!;

  function handleVersionChange(nextVersion: UxVersion) {
    setVersion(nextVersion);
    setActiveFilter("all");
    setBriefDrawerOpen(false);
    if (nextVersion === "v1-diff-overlay") {
      setHighlightChanges(true);
    } else if (nextVersion === "v4-recommended") {
      setHighlightChanges(false);
    }
  }

  function handleFacetChange(nextFacet: FacetKey) {
    setFacetKey(nextFacet);
    setActiveFilter("all");
    setSelectedDroppedId(null);
    const firstTopic = PROTOTYPE_FACETS[nextFacet].topics[0];
    setSelectedTopicId(firstTopic ? firstTopic.id : null);
  }

  function handleSelectTopic(topicId: string) {
    setSelectedDroppedId(null);
    setSelectedTopicId(topicId);
  }

  function handleSelectDropped(droppedId: string) {
    setSelectedTopicId(null);
    setSelectedDroppedId(droppedId);
  }

  function toggleFilterChip(filter: ChangeFilter) {
    const next = activeFilter === filter ? "all" : filter;
    setActiveFilter(next);
    if (version === "v4-recommended" && next !== "all") {
      setHighlightChanges(true);
    }
    if (next === "dropped" && facet.dropped[0]) {
      handleSelectDropped(facet.dropped[0].id);
    }
  }

  return (
    <div className="bg-background text-foreground flex h-screen min-h-[760px] w-full flex-col overflow-hidden">
      {/* Prototype comparison switcher */}
      {showVersionBar && (
        <div className="bg-muted/40 flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge color="inverted" size="sm" text="Prototype" />
            <div className="flex flex-wrap items-center gap-1">
              {UX_VERSIONS.map((item) => (
                <Button
                  key={item.id}
                  text={item.shortLabel}
                  size="sm"
                  variant={version === item.id ? "primary" : "outline"}
                  aria-pressed={version === item.id}
                  onClick={() => handleVersionChange(item.id)}
                />
              ))}
            </div>
          </div>
          <span className="text-muted-foreground text-xs">
            {activeVersionMeta.tagline}
          </span>
        </div>
      )}

      {/* Langfuse Topics page header */}
      <header className="flex shrink-0 flex-col border-b">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5">
          <div className="flex items-center gap-2.5">
            <h1 className="text-base font-bold">Topics</h1>
            <Badge
              color="outline"
              size="sm"
              text="Production support & coding agent"
            />
            <span className="text-muted-foreground font-mono text-xs">
              Clusters processed 3h ago · {baselineMeta.runWindowLabel}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-muted-foreground text-xs">Compare</span>
            <Tabs
              value={baseline}
              onValueChange={(value) => setBaseline(value as BaselineKey)}
            >
              <Tabs.List variant="inset" size="sm">
                <Tabs.Trigger value="yesterday" label="vs. yesterday" />
                <Tabs.Trigger value="week" label="vs. 7 days ago" />
              </Tabs.List>
            </Tabs>
          </div>
        </div>

        {/* Topics toolbar row matching TopicsPage */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2">
              <span className="text-muted-foreground text-xs">Analyze</span>
              <Tabs
                value={facetKey}
                onValueChange={(value) => handleFacetChange(value as FacetKey)}
              >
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

            {version === "v1-diff-overlay" && (
              <div className="flex items-center gap-2 border-l pl-4">
                <Switch
                  size="sm"
                  checked={highlightChanges}
                  onCheckedChange={setHighlightChanges}
                  aria-label="Highlight changes"
                />
                <span className="text-xs font-bold">Diff overlay</span>
              </div>
            )}
          </div>

          <div className="flex items-center gap-3">
            {version === "v2-briefing-rail" && (
              <Button
                text={
                  railCollapsed ? "Show briefing rail" : "Hide briefing rail"
                }
                icon={PanelLeft}
                size="sm"
                variant="outline"
                onClick={() => setRailCollapsed((prev) => !prev)}
              />
            )}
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
        </div>

        {/* Version-specific sub-ribbon */}
        {version === "v1-diff-overlay" && (
          <div className="bg-muted/25 flex flex-wrap items-center justify-between gap-2 border-t px-4 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-muted-foreground mr-1 text-xs font-bold">
                {baselineMeta.comparisonLabel}:
              </span>
              <FilterChip
                label={`${summary.newCount} new`}
                active={activeFilter === "new"}
                color="info"
                onClick={() => toggleFilterChip("new")}
              />
              <FilterChip
                label={`${summary.surgingCount} surging`}
                active={activeFilter === "surging"}
                color="warning"
                onClick={() => toggleFilterChip("surging")}
              />
              <FilterChip
                label={`${summary.splitCount} split`}
                active={activeFilter === "split"}
                color="violet"
                onClick={() => toggleFilterChip("split")}
              />
              {summary.mergedCount > 0 && (
                <FilterChip
                  label={`${summary.mergedCount} merged`}
                  active={activeFilter === "merged"}
                  color="teal"
                  onClick={() => toggleFilterChip("merged")}
                />
              )}
              <FilterChip
                label={`${summary.droppedCount} dropped`}
                active={activeFilter === "dropped"}
                color="outline"
                onClick={() => toggleFilterChip("dropped")}
              />
              {activeFilter !== "all" && (
                <Button
                  text="Clear filter"
                  size="sm"
                  variant="ghost"
                  onClick={() => setActiveFilter("all")}
                />
              )}
            </div>
            <span className="text-muted-foreground text-xs">
              Steady clusters ({summary.steadyCount}) dimmed to neutral while
              diff overlay is active
            </span>
          </div>
        )}

        {version === "v4-recommended" && (
          <div className="bg-muted/25 flex flex-wrap items-center justify-between gap-2 border-t px-4 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-foreground mr-1 text-xs font-bold">
                {baselineMeta.comparisonLabel}
              </span>
              <FilterChip
                label={`${summary.newCount} new`}
                active={activeFilter === "new"}
                color="info"
                onClick={() => toggleFilterChip("new")}
              />
              <FilterChip
                label={`${summary.surgingCount} surging`}
                active={activeFilter === "surging"}
                color="warning"
                onClick={() => toggleFilterChip("surging")}
              />
              <FilterChip
                label={`${summary.splitCount} split`}
                active={activeFilter === "split"}
                color="violet"
                onClick={() => toggleFilterChip("split")}
              />
              {summary.mergedCount > 0 && (
                <FilterChip
                  label={`${summary.mergedCount} merged`}
                  active={activeFilter === "merged"}
                  color="teal"
                  onClick={() => toggleFilterChip("merged")}
                />
              )}
              <FilterChip
                label={`${summary.droppedCount} dropped`}
                active={activeFilter === "dropped"}
                color="outline"
                onClick={() => toggleFilterChip("dropped")}
              />
              {activeFilter !== "all" && (
                <Button
                  text="Reset"
                  size="sm"
                  variant="ghost"
                  onClick={() => setActiveFilter("all")}
                />
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                text={highlightChanges ? "Diff lens on" : "Highlight changes"}
                icon={SlidersHorizontal}
                size="sm"
                variant={highlightChanges ? "primary" : "outline"}
                aria-pressed={highlightChanges}
                onClick={() => {
                  const next = !highlightChanges;
                  setHighlightChanges(next);
                  if (!next) setActiveFilter("all");
                }}
              />
              <Button
                text={briefDrawerOpen ? "Close brief" : "Open brief"}
                icon={Sparkles}
                size="sm"
                variant={briefDrawerOpen ? "secondary" : "outline"}
                aria-pressed={briefDrawerOpen}
                onClick={() => setBriefDrawerOpen((prev) => !prev)}
              />
            </div>
          </div>
        )}
      </header>

      {/* Main split workspace */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* V2 Briefing rail */}
        {version === "v2-briefing-rail" && !railCollapsed && (
          <aside
            aria-label="Morning briefing rail"
            className="bg-muted/15 flex w-80 shrink-0 flex-col border-r"
          >
            <BriefingListContent
              title={`What changed (${baselineMeta.label})`}
              subtitle="Hover a mover to spotlight it on the clean map."
              changedEntries={changedEntries}
              dropped={facet.dropped}
              baseline={baseline}
              viewMode={viewMode}
              selectedTopicId={selectedTopicId}
              selectedDroppedId={selectedDroppedId}
              onSelectTopic={handleSelectTopic}
              onSelectDropped={handleSelectDropped}
              onHoverTopic={setHoveredTopicId}
            />
          </aside>
        )}

        {/* V4 Docked Morning Brief drawer (pushes map so hovered tiles stay visible) */}
        {version === "v4-recommended" && briefDrawerOpen && (
          <aside
            aria-label="Morning brief drawer"
            className="bg-muted/15 flex w-80 shrink-0 flex-col border-r"
          >
            <div className="bg-background flex items-center justify-between border-b px-3 py-2.5">
              <div className="flex items-center gap-1.5">
                <Sparkles size="sm" aria-hidden />
                <span className="text-xs font-bold">
                  Morning brief · {facet.name}
                </span>
              </div>
              <IconButton
                icon={X}
                label="Close morning brief"
                variant="ghost"
                size="sm"
                onClick={() => setBriefDrawerOpen(false)}
              />
            </div>
            <BriefingListContent
              title={baselineMeta.comparisonLabel}
              subtitle="Click any cluster to inspect lineage, or hover to spotlight on the map."
              changedEntries={changedEntries}
              dropped={facet.dropped}
              baseline={baseline}
              viewMode={viewMode}
              selectedTopicId={selectedTopicId}
              selectedDroppedId={selectedDroppedId}
              onSelectTopic={handleSelectTopic}
              onSelectDropped={handleSelectDropped}
              onHoverTopic={setHoveredTopicId}
            />
          </aside>
        )}

        {/* Visualization pane */}
        <main className="relative flex min-h-0 min-w-0 flex-[1.5] flex-col overflow-hidden border-r">
          {viewMode === "treemap" ? (
            <TopicsWhatsNewTreemap
              version={version}
              facet={facet}
              baseline={baseline}
              showUnassigned={showUnassigned}
              highlightChanges={highlightChanges}
              showDroppedStrip={
                version === "v1-diff-overlay" ||
                (version === "v4-recommended" && highlightChanges)
              }
              activeFilter={activeFilter}
              selectedTopicId={selectedTopicId}
              selectedDroppedId={selectedDroppedId}
              spotlightTopicId={hoveredTopicId}
              onSelectTopic={handleSelectTopic}
              onSelectDropped={handleSelectDropped}
              onHoverTopic={setHoveredTopicId}
            />
          ) : (
            <TopicsWhatsNewScatter
              version={version}
              facet={facet}
              baseline={baseline}
              showUnassigned={showUnassigned}
              highlightChanges={highlightChanges}
              activeFilter={activeFilter}
              selectedTopicId={selectedTopicId}
              selectedDroppedId={selectedDroppedId}
              spotlightTopicId={hoveredTopicId}
              onSelectTopic={handleSelectTopic}
              onSelectDropped={handleSelectDropped}
              onHoverTopic={setHoveredTopicId}
            />
          )}
        </main>

        {/* Right-hand trace & diff inspector */}
        <div className="flex min-h-0 w-[390px] shrink-0 flex-col overflow-hidden">
          <TopicsChangeInspector
            topic={selectedTopic}
            droppedTopic={selectedDropped}
            delta={selectedDelta}
            baseline={baseline}
            viewMode={viewMode}
            showHaloAction={version === "v4-recommended"}
            onSelectTopicId={handleSelectTopic}
            onClose={() => {
              setSelectedTopicId(null);
              setSelectedDroppedId(null);
            }}
            siblingTopics={facet.topics}
            topMoverTopics={changedEntries.map((entry) => entry.topic)}
          />
        </div>
      </div>
    </div>
  );
}

function FilterChip({
  label,
  active,
  color,
  onClick,
}: {
  label: string;
  active: boolean;
  color: "info" | "warning" | "violet" | "teal" | "outline";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "rounded-full transition-opacity",
        active
          ? "ring-foreground ring-2 ring-offset-1"
          : "opacity-90 hover:opacity-100",
      )}
    >
      <Badge color={color} size="sm" text={label} interactive />
    </button>
  );
}

function BriefingListContent({
  title,
  subtitle,
  changedEntries,
  dropped,
  baseline,
  viewMode,
  selectedTopicId,
  selectedDroppedId,
  onSelectTopic,
  onSelectDropped,
  onHoverTopic,
}: {
  title: string;
  subtitle: string;
  changedEntries: readonly {
    topic: PrototypeTopic;
    delta: TopicDeltaMetrics;
  }[];
  dropped: readonly (typeof PROTOTYPE_FACETS)["issues"]["dropped"][number][];
  baseline: BaselineKey;
  viewMode: ViewMode;
  selectedTopicId: string | null;
  selectedDroppedId: string | null;
  onSelectTopic: (topicId: string) => void;
  onSelectDropped: (droppedId: string) => void;
  onHoverTopic: (topicId: string | null) => void;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="shrink-0 border-b px-3 py-2.5">
        <div className="text-xs font-bold">{title}</div>
        <p className="text-muted-foreground mt-0.5 text-xs">{subtitle}</p>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-3">
        {changedEntries.map(({ topic, delta }) => {
          const isSelected = selectedTopicId === topic.id;
          return (
            <button
              key={topic.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelectTopic(topic.id)}
              onMouseEnter={() => onHoverTopic(topic.id)}
              onMouseLeave={() => onHoverTopic(null)}
              className={cn(
                "flex flex-col gap-1 rounded-md border px-2.5 py-2 text-left transition-colors",
                isSelected
                  ? "border-foreground bg-muted/80"
                  : "border-border bg-background hover:bg-muted/50",
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    aria-hidden
                    className="size-2.5 shrink-0 rounded-xs"
                    style={{
                      backgroundColor:
                        viewMode === "scatter"
                          ? scatterSwatchColor(topic.colorRank)
                          : treemapSwatchColor(topic.colorRank),
                    }}
                  />
                  <span
                    className="min-w-0 truncate text-xs font-bold"
                    title={topic.name}
                  >
                    {topic.name}
                  </span>
                </span>
                <MoverBadge delta={delta} />
              </div>

              <div className="text-muted-foreground flex items-center justify-between text-xs">
                <span className="font-mono tabular-nums">
                  {formatBriefingCountText(topic.todayCount, delta)}
                </span>
                <ChevronRight size="sm" aria-hidden />
              </div>

              <p className="text-muted-foreground line-clamp-2 text-xs">
                {formatTopicSummaryForBaseline(topic, delta, baseline)}
              </p>
            </button>
          );
        })}

        {dropped.length > 0 && (
          <div className="mt-2 flex flex-col gap-1.5 border-t pt-2.5">
            <span className="text-muted-foreground text-xs font-bold">
              Dropped since {baseline === "yesterday" ? "yesterday" : "7d ago"}
            </span>
            {dropped.map((item) => {
              const isSelected = selectedDroppedId === item.id;
              const prev =
                baseline === "yesterday"
                  ? item.yesterdayCount
                  : item.weekAgoCount;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => onSelectDropped(item.id)}
                  className={cn(
                    "flex flex-col gap-0.5 rounded-md border border-dashed px-2.5 py-2 text-left transition-colors",
                    isSelected
                      ? "border-foreground bg-muted/70"
                      : "border-border bg-background hover:bg-muted/40",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="text-muted-foreground min-w-0 truncate text-xs line-through"
                      title={item.name}
                    >
                      {item.name}
                    </span>
                    <span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
                      {prev} → 0
                    </span>
                  </div>
                  <span className="text-muted-foreground text-xs">
                    Last seen {item.lastSeenLabel}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function MoverBadge({ delta }: { delta: TopicDeltaMetrics }) {
  if (delta.category === "new") {
    return <Badge color="info" size="sm" text="New" />;
  }
  if (delta.category === "surging") {
    return (
      <Badge
        color="warning"
        size="sm"
        leadingIcon={ArrowUpRight}
        text={delta.deltaLabel}
      />
    );
  }
  if (delta.category === "split") {
    return (
      <Badge color="violet" size="sm" leadingIcon={GitFork} text="Split" />
    );
  }
  if (delta.category === "merged") {
    return (
      <Badge color="teal" size="sm" leadingIcon={GitMerge} text="Merged" />
    );
  }
  return (
    <Badge
      color="success"
      size="sm"
      leadingIcon={ArrowDownRight}
      text={delta.deltaLabel}
    />
  );
}

function formatBriefingCountText(
  todayCount: number,
  delta: TopicDeltaMetrics,
): string {
  if (delta.category === "new") return `${todayCount} traces (was 0)`;
  if (delta.baselineCount > 0 && delta.category !== "split") {
    return `${todayCount} traces (was ${delta.baselineCount})`;
  }
  return `${todayCount} traces`;
}

function rankMover(delta: TopicDeltaMetrics): number {
  if (delta.category === "new") return 0;
  if (delta.category === "surging") return 1;
  if (delta.category === "split") return 2;
  if (delta.category === "merged") return 3;
  if (delta.category === "cooling") return 4;
  return 5;
}
