import { useState } from "react";
import { Check } from "@langfuse/icons";
import { cn } from "@/src/utils/tailwind";
import {
  changeBetween,
  COMPARE_DAYS,
  type TopicChange,
} from "./topic-change-mock";
import {
  COMPARE_WINDOW_DAYS,
  type DayRange,
  defaultRanges,
  TopicComparePeriods,
} from "./TopicComparePeriods";

type CompareOption = number | "custom";
type Periods = { a: DayRange; b: DayRange };

/** Days back a comparison can reach with one click. */
const COMPARE_PERIODS = [1, 7, 14, 30];
/** A preset compares today (B) with the single day that many days back (A). */
const presetRanges = (days: number): Periods => {
  const todayIndex = COMPARE_WINDOW_DAYS - 1;
  return {
    a: [todayIndex - days, todayIndex - days],
    b: [todayIndex, todayIndex],
  };
};
const periodLabel = (days: number) =>
  days === 1 ? "1 day ago" : `${days} days ago`;

/** The periods the timeline shows: the hovered option's, else the selected ones. */
function shownPeriods(
  hovered: CompareOption | null,
  selected: Periods,
  custom: Periods,
) {
  if (hovered === "custom") return custom;
  if (hovered !== null) return presetRanges(hovered);
  return selected;
}

/** A period's traces are the mean of its days. */
function periodCount(countAt: (daysAgo: number) => number, range: DayRange) {
  let sum = 0;
  for (let day = range[0]; day <= range[1]; day++)
    sum += countAt(COMPARE_WINDOW_DAYS - 1 - day);
  return Math.round(sum / (range[1] - range[0] + 1));
}

/** The compared periods, A and B, as day ranges on the past 30 days; a preset or a custom pair. */
export function useComparePeriods() {
  const [compareDays, setCompareDays] = useState<CompareOption>(COMPARE_DAYS);
  const [today] = useState(Date.now);
  const [periods, setPeriods] = useState(() => presetRanges(COMPARE_DAYS));
  const [hovered, setHovered] = useState<CompareOption | null>(null);
  const customRanges =
    compareDays === "custom" ? periods : defaultRanges(COMPARE_WINDOW_DAYS);
  const timelinePeriods = shownPeriods(hovered, periods, customRanges);
  return {
    compareDays,
    timelinePeriods,
    hovered,
    today,
    setHovered,
    pick: (option: CompareOption) => {
      setCompareDays(option);
      setPeriods(option === "custom" ? customRanges : presetRanges(option));
    },
    // Dragging starts from the periods on screen and makes the comparison custom.
    setCustomPeriods: (next: Partial<Periods>) => {
      setCompareDays("custom");
      setHovered("custom");
      setPeriods({ ...timelinePeriods, ...next });
    },
    /** What follows "Compare to" on the picker's button. */
    label: compareDays === "custom" ? "custom range" : periodLabel(compareDays),
    /** The change column's header. */
    changeTitle:
      compareDays === "custom" ? "Change, B vs A" : `${compareDays}-day change`,
    /** A topic's change from A to B, given its traces on the day `daysAgo` back. */
    change: (countAt: (daysAgo: number) => number): TopicChange =>
      compareDays === "custom"
        ? changeBetween(
            periodCount(countAt, periods.b),
            periodCount(countAt, periods.a),
          )
        : changeBetween(countAt(0), countAt(compareDays)),
  };
}

/** Presets on the left, the timeline on the right: a preset places A and B, dragging makes it custom. */
export function TopicComparePicker({
  compare,
  totals,
}: {
  compare: ReturnType<typeof useComparePeriods>;
  /** Traces per day in the window, oldest first. */
  totals: number[];
}) {
  return (
    <div className="flex min-w-0">
      <div
        role="radiogroup"
        aria-label="Compare to"
        className="flex w-40 shrink-0 flex-col border-r p-1"
        onPointerLeave={() => {
          if (compare.hovered !== "custom") compare.setHovered(null);
        }}
      >
        {[...COMPARE_PERIODS, "custom" as const].map((option) => {
          const checked = option === compare.compareDays;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={checked}
              className={cn(
                "hover:bg-accent focus-visible:ring-ring flex h-8 shrink-0 items-center justify-between gap-2 rounded-sm px-2 text-left text-sm focus-visible:ring-2 focus-visible:outline-hidden",
                option === compare.hovered && "bg-accent",
              )}
              onPointerEnter={() => compare.setHovered(option)}
              onClick={() => compare.pick(option)}
            >
              {option === "custom" ? "Custom range" : periodLabel(option)}
              {checked && <Check size="sm" color="muted" aria-hidden />}
            </button>
          );
        })}
      </div>
      <div className="flex w-[30rem] min-w-0 p-4">
        <TopicComparePeriods
          totals={totals}
          rangeA={compare.timelinePeriods.a}
          rangeB={compare.timelinePeriods.b}
          onRangeA={(a) => compare.setCustomPeriods({ a })}
          onRangeB={(b) => compare.setCustomPeriods({ b })}
          today={compare.today}
        />
      </div>
    </div>
  );
}
