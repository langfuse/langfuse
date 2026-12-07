import { type ReactNode } from "react";
import { ArrowUpDown, Eye, EyeOff, History } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { TimeRangePicker } from "@/src/components/date-picker";
import { type TimeRange } from "@/src/utils/date-range-utils";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { TopicsDisappearedPopover } from "./TopicsDisappearedPopover";
import {
  type DisappearedTopic,
  runDateLabel,
  type TopicDiffFilter,
  type TopicDiffSort,
  type TopicRun,
} from "./topic-run-diff";

/** Runs are nightly, so shorter presets would always compare to the same run. */
const COMPARE_PRESETS = ["last1Day", "last3Days", "last7Days", "last14Days"];

const FILTERS: { value: TopicDiffFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "new", label: "New" },
  { value: "growing", label: "Growing" },
  { value: "shrinking", label: "Shrinking" },
];

const SORTS: { value: TopicDiffSort; label: string }[] = [
  { value: "volume", label: "Volume" },
  { value: "new_first", label: "New first" },
  { value: "growth_desc", label: "Fastest growing" },
  { value: "growth_asc", label: "Fastest shrinking" },
];

type TopicsDiffBarProps = {
  /** A preset counts back from the active run; a custom range picks both runs. */
  compareTo: TimeRange;
  onCompareToChange: (compareTo: TimeRange) => void;
  /** The run the comparison resolved to; null when there is no earlier run. */
  baselineRun: TopicRun | null;
  activeRun: TopicRun;
  showDiff: boolean;
  /** Omitted when the toggle lives elsewhere, e.g. in the facet row. */
  onShowDiffChange?: (showDiff: boolean) => void;
  filter: TopicDiffFilter;
  onFilterChange: (filter: TopicDiffFilter) => void;
  filterCounts: Record<TopicDiffFilter, number>;
  disappeared: readonly DisappearedTopic[];
  sort: TopicDiffSort;
  onSortChange: (sort: TopicDiffSort) => void;
  onSelectRun: (runId: string) => void;
  timeMachine: boolean;
  onTimeMachineChange: (timeMachine: boolean) => void;
  /** Set while viewing a past run, which the bar then flags. */
  onBackToLatest?: () => void;
  /** While set, replaces the bar's controls in place, e.g. the time machine scrubber. */
  replacement?: ReactNode;
};

/** The comparison controls below the facet row, shared by every results view. */
export function TopicsDiffBar({
  compareTo,
  onCompareToChange,
  baselineRun,
  activeRun,
  showDiff,
  onShowDiffChange,
  filter,
  onFilterChange,
  filterCounts,
  disappeared,
  sort,
  onSortChange,
  onSelectRun,
  timeMachine,
  onTimeMachineChange,
  onBackToLatest,
  replacement,
}: TopicsDiffBarProps) {
  const sortLabel = SORTS.find((option) => option.value === sort)?.label;
  const diffShown = showDiff && baselineRun !== null;
  return (
    <div
      role="toolbar"
      aria-label="Compare runs"
      className="flex min-h-11 shrink-0 items-center gap-3 border-b px-4 py-1.5 text-sm"
    >
      {replacement ?? (
        <>
          <span className="text-muted-foreground flex shrink-0 items-center gap-2 whitespace-nowrap">
            Compare to
            <TimeRangePicker
              timeRange={compareTo}
              onTimeRangeChange={onCompareToChange}
              timeRangePresets={COMPARE_PRESETS}
              disabled={{ after: activeRun.startedAt }}
              className="my-0"
            />
          </span>
          {baselineRun && (
            <span className="text-muted-foreground shrink-0 font-mono text-xs whitespace-nowrap">
              {runDateLabel(baselineRun)} → {runDateLabel(activeRun)}
            </span>
          )}
          {onBackToLatest && (
            <span className="flex shrink-0 items-center gap-1">
              <Badge
                text={`Past map · ${runDateLabel(activeRun)}`}
                color="warning"
                size="md"
                leadingIcon={History}
              />
              <Button
                text="Back to latest"
                variant="ghost"
                size="sm"
                onClick={onBackToLatest}
              />
            </span>
          )}
          {onShowDiffChange && (
            <Button
              text={showDiff ? "Hide diff" : "Show diff"}
              icon={showDiff ? EyeOff : Eye}
              variant="ghost"
              size="sm"
              disabled={baselineRun === null}
              onClick={() => onShowDiffChange(!showDiff)}
            />
          )}
          {diffShown && (
            <div className="flex min-w-0 items-center gap-2">
              <span aria-hidden className="bg-border h-5 w-px shrink-0" />
              <Tabs
                value={filter}
                onValueChange={(next) =>
                  onFilterChange(next as TopicDiffFilter)
                }
              >
                <Tabs.List variant="inset" size="sm" aria-label="Change filter">
                  {FILTERS.map((option) => (
                    <Tabs.Trigger
                      key={option.value}
                      value={option.value}
                      label={option.label}
                      count={filterCounts[option.value]}
                    />
                  ))}
                </Tabs.List>
              </Tabs>
              <TopicsDisappearedPopover
                disappeared={disappeared}
                baselineRun={baselineRun}
                activeRun={activeRun}
                onSelectRun={onSelectRun}
              />
              <DropdownMenu
                ariaLabel="Sort topics"
                width="auto"
                items={SORTS.map((option) => ({
                  id: option.value,
                  type: "checkbox" as const,
                  title: option.label,
                  checked: option.value === sort,
                  onCheckedChange: () => onSortChange(option.value),
                }))}
              >
                {({ getTriggerProps }) => (
                  <button
                    type="button"
                    aria-label={`Sort: ${sortLabel}`}
                    className="text-muted-foreground hover:text-foreground focus-visible:ring-ring flex h-7 shrink-0 items-center gap-1 rounded-md px-2 focus-visible:ring-2 focus-visible:outline-hidden"
                    {...getTriggerProps()}
                  >
                    <ArrowUpDown size="sm" aria-hidden />
                    {sortLabel}
                  </button>
                )}
              </DropdownMenu>
            </div>
          )}
          <span className="ml-auto shrink-0">
            <Button
              text="Time machine"
              icon={History}
              variant={timeMachine ? "secondary" : "outline"}
              size="sm"
              aria-pressed={timeMachine}
              onClick={() => onTimeMachineChange(!timeMachine)}
            />
          </span>
        </>
      )}
    </div>
  );
}
