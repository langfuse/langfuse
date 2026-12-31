import { useState } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  EyeOff,
  Ghost,
  Pause,
  Play,
  Sparkles,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { cn } from "@/src/utils/tailwind";
import {
  type ClusteringRun,
  type ComparePreset,
  type DisappearedTopicEntry,
  type GrowthFilter,
  type PrototypeIteration,
  type TopicSortKey,
} from "./time-series-fixture";

type TopicsDiffControlBarProps = {
  iteration: PrototypeIteration;
  comparePreset: ComparePreset;
  customDate: string;
  baselineRun: ClusteringRun | null;
  showDiff: boolean;
  growthFilter: GrowthFilter;
  sortBy: TopicSortKey;
  totalTopicsCount: number;
  newCount: number;
  growingCount: number;
  shrinkingCount: number;
  disappearedTopics: readonly DisappearedTopicEntry[];
  timeMachineActive: boolean;
  runs: readonly ClusteringRun[];
  activeRunIndex: number;
  includeOnlineRuns: boolean;
  isPlaying: boolean;
  initialDisappearedHoverOpen?: boolean;
  initialCompareMenuOpen?: boolean;
  onSelectComparePreset: (preset: ComparePreset) => void;
  onChangeCustomDate: (date: string) => void;
  onToggleShowDiff: (next: boolean) => void;
  onChangeGrowthFilter: (filter: GrowthFilter) => void;
  onChangeSortBy: (sort: TopicSortKey) => void;
  onToggleTimeMachine: () => void;
  onSelectRunIndex: (index: number) => void;
  onToggleIncludeOnline: (checked: boolean) => void;
  onTogglePlay: () => void;
  onJumpToDisappearedRun: (runId: string, topicId: string) => void;
};

const COMPARE_OPTIONS: readonly {
  id: ComparePreset;
  label: string;
  hint: string;
}[] = [
  { id: "1d", label: "Yesterday", hint: "1 day ago" },
  { id: "7d", label: "7 days ago", hint: "Weekly" },
  { id: "14d", label: "14 days ago", hint: "2 weeks" },
  { id: "custom", label: "Custom date…", hint: "Pick any date" },
] as const;

export function TopicsDiffControlBar({
  iteration,
  comparePreset,
  customDate,
  baselineRun,
  showDiff,
  growthFilter,
  sortBy,
  totalTopicsCount,
  newCount,
  growingCount,
  shrinkingCount,
  disappearedTopics,
  timeMachineActive,
  runs,
  activeRunIndex,
  includeOnlineRuns,
  isPlaying,
  initialDisappearedHoverOpen = false,
  initialCompareMenuOpen = false,
  onSelectComparePreset,
  onChangeCustomDate,
  onToggleShowDiff,
  onChangeGrowthFilter,
  onChangeSortBy,
  onToggleTimeMachine,
  onSelectRunIndex,
  onToggleIncludeOnline,
  onTogglePlay,
  onJumpToDisappearedRun,
}: TopicsDiffControlBarProps) {
  const [compareOpen, setCompareOpen] = useState(initialCompareMenuOpen);
  const [disappearedHovered, setDisappearedHovered] = useState(false);
  const [disappearedPinned, setDisappearedPinned] = useState(
    initialDisappearedHoverOpen,
  );
  const disappearedOpen = disappearedHovered || disappearedPinned;

  const activeRun = runs[activeRunIndex] ?? runs[runs.length - 1]!;
  const maxIndex = Math.max(0, runs.length - 1);

  // V1 morphs the bar itself into the inline time-machine scrubber when toggled on.
  if (iteration === "v1-morphing-bar" && timeMachineActive) {
    return (
      <section
        aria-label="Time machine controls"
        className="bg-muted/25 flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-4 py-2"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
          <div className="flex items-center gap-1.5">
            <Clock size="sm" aria-hidden />
            <span className="text-xs font-bold">Time machine</span>
            <div className="bg-background ml-1 flex items-center gap-0.5 rounded-md border p-0.5">
              <IconButton
                icon={ChevronLeft}
                label="Previous run"
                variant="ghost"
                size="sm"
                disabled={activeRunIndex <= 0}
                onClick={() =>
                  onSelectRunIndex(Math.max(0, activeRunIndex - 1))
                }
              />
              <IconButton
                icon={isPlaying ? Pause : Play}
                label={isPlaying ? "Pause playback" : "Play across runs"}
                variant="ghost"
                size="sm"
                onClick={onTogglePlay}
              />
              <IconButton
                icon={ChevronRight}
                label="Next run"
                variant="ghost"
                size="sm"
                disabled={activeRunIndex >= maxIndex}
                onClick={() =>
                  onSelectRunIndex(Math.min(maxIndex, activeRunIndex + 1))
                }
              />
            </div>
            <span className="font-mono text-xs font-bold">
              {activeRun.shortLabel}
            </span>
            <Badge
              color={activeRun.kind === "online" ? "teal" : "outline"}
              size="sm"
              text={activeRun.kind === "online" ? "Online" : "Nightly"}
            />
          </div>

          <div className="flex min-w-[260px] flex-1 items-center gap-2">
            <span className="text-muted-foreground shrink-0 font-mono text-xs whitespace-nowrap">
              {runs[0]?.shortLabel}
            </span>
            <input
              type="range"
              aria-label="Scrub clustering runs"
              min={0}
              max={maxIndex}
              step={1}
              value={activeRunIndex}
              onChange={(event) => onSelectRunIndex(Number(event.target.value))}
              className="accent-foreground h-1.5 w-full cursor-pointer"
            />
            <span className="text-muted-foreground shrink-0 font-mono text-xs whitespace-nowrap">
              {runs[runs.length - 1]?.shortLabel}
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-3">
          <label className="flex cursor-pointer items-center gap-1.5 text-xs">
            <Switch
              size="sm"
              checked={includeOnlineRuns}
              onCheckedChange={onToggleIncludeOnline}
              aria-label="Include online runs"
            />
            <span className="text-muted-foreground">Online runs</span>
          </label>
          <Button
            text="Back to compare"
            variant="secondary"
            size="sm"
            onClick={onToggleTimeMachine}
          />
        </div>
      </section>
    );
  }

  const compareLabel = formatCompareText(
    comparePreset,
    baselineRun?.shortLabel ?? null,
  );

  return (
    <section
      aria-label="Topic change discovery controls"
      className="bg-muted/20 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t px-4 py-1.5"
    >
      {/* Left + Center: Compare to dropdown, Show/Hide diff, and New/Growing/Shrinking/Disappeared */}
      <div className="flex flex-wrap items-center gap-2">
        {/* Compare to dropdown */}
        <div className="relative">
          <button
            type="button"
            aria-expanded={compareOpen}
            onClick={() => setCompareOpen((prev) => !prev)}
            className="bg-background hover:bg-muted/60 inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors"
          >
            <span className="text-muted-foreground flex items-center">
              <Calendar size="sm" aria-hidden />
            </span>
            <span className="text-muted-foreground">Compare to:</span>
            <span className="font-bold">{compareLabel}</span>
            <span className="text-muted-foreground flex items-center">
              <ChevronDown size="sm" aria-hidden />
            </span>
          </button>

          {compareOpen && (
            <div
              role="dialog"
              aria-label="Compare to past time"
              className="bg-background absolute top-full left-0 z-40 mt-1.5 flex w-64 flex-col gap-1 rounded-md border p-2 shadow-lg"
            >
              <div className="text-muted-foreground px-2 py-1 text-xs font-bold">
                Compare against past run
              </div>
              {COMPARE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => {
                    onSelectComparePreset(option.id);
                    if (!showDiff) onToggleShowDiff(true);
                    if (option.id !== "custom") setCompareOpen(false);
                  }}
                  className={cn(
                    "flex items-center justify-between rounded-sm px-2 py-1.5 text-left text-xs transition-colors",
                    comparePreset === option.id
                      ? "bg-muted text-foreground font-bold"
                      : "hover:bg-muted/60 text-foreground",
                  )}
                >
                  <span>{option.label}</span>
                  <span className="text-muted-foreground font-normal">
                    {option.hint}
                  </span>
                </button>
              ))}

              {comparePreset === "custom" && (
                <div className="mt-1 flex flex-col gap-1.5 border-t px-2 pt-2">
                  <label className="text-muted-foreground text-xs">
                    Baseline date (nearest run)
                  </label>
                  <input
                    type="date"
                    aria-label="Custom baseline date"
                    min="2026-11-23"
                    max={activeRun.isoDate}
                    value={customDate}
                    onChange={(event) => onChangeCustomDate(event.target.value)}
                    className="bg-background rounded-sm border px-2 py-1 font-mono text-xs"
                  />
                  {baselineRun && (
                    <span className="text-muted-foreground font-mono text-xs">
                      Matched: {baselineRun.fullLabel}
                    </span>
                  )}
                  <Button
                    text="Apply"
                    size="sm"
                    variant="primary"
                    onClick={() => setCompareOpen(false)}
                  />
                </div>
              )}
            </div>
          )}
        </div>

        {/* Show / hide time diff toggle */}
        <Button
          text={showDiff ? "Hide diff" : "Show diff"}
          icon={showDiff ? EyeOff : Eye}
          size="sm"
          variant={showDiff ? "ghost" : "outline"}
          aria-pressed={showDiff}
          onClick={() => onToggleShowDiff(!showDiff)}
        />

        {/* Filter pills + Disappeared hover list (shown when diff is active) */}
        {showDiff && baselineRun && (
          <div className="flex flex-wrap items-center gap-1.5 border-l pl-2.5">
            <DiffFilterPill
              label={`All (${totalTopicsCount})`}
              active={growthFilter === "all"}
              onClick={() => onChangeGrowthFilter("all")}
            />
            <DiffFilterPill
              label={`New (${newCount})`}
              icon="new"
              active={growthFilter === "new"}
              onClick={() =>
                onChangeGrowthFilter(growthFilter === "new" ? "all" : "new")
              }
            />
            <DiffFilterPill
              label={`Growing (${growingCount})`}
              icon="growing"
              active={growthFilter === "growing"}
              onClick={() =>
                onChangeGrowthFilter(
                  growthFilter === "growing" ? "all" : "growing",
                )
              }
            />
            <DiffFilterPill
              label={`Shrinking (${shrinkingCount})`}
              icon="shrinking"
              active={growthFilter === "shrinking"}
              onClick={() =>
                onChangeGrowthFilter(
                  growthFilter === "shrinking" ? "all" : "shrinking",
                )
              }
            />

            {/* Disappeared pill with hover popover listing when each topic disappeared */}
            <div
              className="relative"
              onMouseEnter={() => setDisappearedHovered(true)}
              onMouseLeave={() => setDisappearedHovered(false)}
            >
              <button
                type="button"
                aria-expanded={disappearedOpen}
                onClick={() => setDisappearedPinned((prev) => !prev)}
                className={cn(
                  "inline-flex items-center gap-1 rounded-md border border-dashed px-2 py-0.5 text-xs transition-colors",
                  disappearedOpen
                    ? "border-foreground bg-muted text-foreground font-bold"
                    : "border-border bg-background hover:bg-muted text-muted-foreground hover:text-foreground",
                )}
              >
                <Ghost size="sm" aria-hidden />
                Disappeared ({disappearedTopics.length})
              </button>

              {disappearedOpen && (
                <div className="absolute top-full left-0 z-40 pt-1.5">
                  <div
                    role="dialog"
                    aria-label="Disappeared topics"
                    className="bg-background flex w-80 flex-col gap-2 rounded-md border p-3 shadow-lg"
                  >
                    <div className="flex items-center justify-between gap-2 border-b pb-1.5">
                      <span className="text-xs font-bold">
                        Disappeared since {baselineRun.shortLabel}
                      </span>
                      <span className="text-muted-foreground font-mono text-xs">
                        {disappearedTopics.length} topics
                      </span>
                    </div>

                    {disappearedTopics.length === 0 ? (
                      <p className="text-muted-foreground text-xs">
                        No topics disappeared between {baselineRun.shortLabel}{" "}
                        and {activeRun.shortLabel}.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {disappearedTopics.map((item) => (
                          <button
                            key={item.topic.id}
                            type="button"
                            onClick={() => {
                              onJumpToDisappearedRun(
                                item.lastSeenRunId,
                                item.topic.id,
                              );
                              setDisappearedPinned(false);
                              setDisappearedHovered(false);
                            }}
                            className="hover:bg-muted/60 flex flex-col gap-0.5 rounded-sm border p-2 text-left transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className="min-w-0 truncate text-xs font-bold"
                                title={item.topic.name}
                              >
                                {item.topic.name}
                              </span>
                              <span className="text-muted-foreground shrink-0 font-mono text-xs tabular-nums">
                                {item.baselineCount} → 0
                              </span>
                            </div>
                            <span className="text-muted-foreground text-xs">
                              Disappeared:{" "}
                              <span className="text-foreground font-mono">
                                {item.disappearedAtLabel}
                              </span>
                            </span>
                            <span className="text-muted-foreground text-xs">
                              Last seen: {item.lastSeenLabel}
                              {item.reasonHint ? ` · ${item.reasonHint}` : ""}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                    <span className="text-muted-foreground text-xs">
                      Click a topic to jump the timeline to its last active run.
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Compact Sort selector */}
            <div className="ml-1 flex items-center gap-1 border-l pl-2 text-xs">
              <span className="text-muted-foreground">Sort:</span>
              <label className="relative inline-flex items-center">
                <select
                  aria-label="Sort topics by"
                  value={sortBy}
                  onChange={(event) =>
                    onChangeSortBy(event.target.value as TopicSortKey)
                  }
                  className="bg-background hover:bg-muted/50 cursor-pointer appearance-none rounded-sm border py-0.5 pr-6 pl-2 text-xs font-bold"
                >
                  <option value="volume">Volume</option>
                  <option value="new_first">New first</option>
                  <option value="growth_desc">Fastest growing</option>
                  <option value="growth_asc">Fastest shrinking</option>
                </select>
                <span className="text-muted-foreground pointer-events-none absolute right-1.5 flex items-center">
                  <ChevronDown size="sm" aria-hidden />
                </span>
              </label>
            </div>
          </div>
        )}
      </div>

      {/* Right side of the exact same horizontal bar: switch to Time machine view */}
      <Button
        text={timeMachineActive ? "Exit time machine" : "Time machine"}
        icon={Clock}
        size="sm"
        variant={timeMachineActive ? "primary" : "outline"}
        aria-pressed={timeMachineActive}
        onClick={onToggleTimeMachine}
      />
    </section>
  );
}

function DiffFilterPill({
  label,
  active,
  icon,
  onClick,
}: {
  label: string;
  active: boolean;
  icon?: "new" | "growing" | "shrinking";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs transition-colors",
        active
          ? "border-foreground bg-foreground text-background font-bold"
          : "border-border bg-background hover:bg-muted text-foreground",
      )}
    >
      {icon === "new" && <Sparkles size="sm" aria-hidden />}
      {icon === "growing" && <ArrowUpRight size="sm" aria-hidden />}
      {icon === "shrinking" && <ArrowDownRight size="sm" aria-hidden />}
      {label}
    </button>
  );
}

function formatCompareText(
  preset: ComparePreset,
  baselineShortLabel: string | null,
): string {
  if (preset === "1d") {
    return baselineShortLabel
      ? `Yesterday (${baselineShortLabel})`
      : "Yesterday";
  }
  if (preset === "7d") {
    return baselineShortLabel
      ? `7 days ago (${baselineShortLabel})`
      : "7 days ago";
  }
  if (preset === "14d") {
    return baselineShortLabel
      ? `14 days ago (${baselineShortLabel})`
      : "14 days ago";
  }
  return baselineShortLabel ?? "Custom date";
}
