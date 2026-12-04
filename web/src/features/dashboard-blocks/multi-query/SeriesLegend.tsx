import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useMediaQuery } from "react-responsive";
import { ControlledHoverCard } from "@/src/components/design-system/ControlledHoverCard/ControlledHoverCard";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { cn } from "@/src/utils/tailwind";

type LegendSeries = { id: string; label: string; color: string };

/** Each series is a colour checkbox; hidden ones stay in place, unchecked and dimmed. */
export function SeriesLegend({
  series,
  hidden,
  onToggle,
}: {
  series: LegendSeries[];
  hidden: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  const overflowButton = useRef<HTMLButtonElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const measurementRow = useRef<HTMLDivElement>(null);
  const [visibleCount, setVisibleCount] = useState(0);
  const measuredItems = series.slice(0, 20);
  const itemSignature = JSON.stringify(
    measuredItems.map(({ id, label }) => [id, label]),
  );
  const seriesCount = series.length;

  // Observe the fixed result area, not the legend's content-driven height.
  useLayoutEffect(() => {
    const root = container.current;
    const measurement = measurementRow.current;
    const resultArea = root?.parentElement;
    if (!root || !measurement || !resultArea) return;
    const measure = () => {
      const items = Array.from(measurement.children) as HTMLElement[];
      const overflow = items.pop();
      const gap =
        Number.parseFloat(getComputedStyle(measurement).columnGap) || 0;
      const rowHeight = Math.max(
        overflow?.offsetHeight ?? 0,
        ...items.map((item) => item.offsetHeight),
      );
      const maxRows = Math.min(
        3,
        Math.max(
          1,
          Math.floor((resultArea.clientHeight * 0.2 + gap) / (rowHeight + gap)),
        ),
      );
      const width = root.clientWidth;
      if (width === 0 || rowHeight === 0) return;
      const fits = (widths: number[]) => {
        let rows = 1;
        let used = 0;
        for (const itemWidth of widths) {
          if (used > 0 && used + gap + itemWidth > width) {
            rows++;
            used = 0;
          }
          used += (used > 0 ? gap : 0) + itemWidth;
        }
        return rows <= maxRows;
      };
      const widths = items.map((item) => item.getBoundingClientRect().width);
      let count = widths.length;
      while (
        count > 0 &&
        !fits([
          ...widths.slice(0, count),
          ...(count < seriesCount
            ? [overflow?.getBoundingClientRect().width ?? 0]
            : []),
        ])
      )
        count--;
      setVisibleCount(count);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(resultArea);
    observer.observe(root);
    for (const child of measurement.children) observer.observe(child);
    return () => observer.disconnect();
  }, [itemSignature, seriesCount]);
  const expandedLegend = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const hasHover = useMediaQuery({ query: "(hover: hover)" });
  const searchable = series.length > 12;
  const matches =
    searchable && search.trim()
      ? series.filter((item) =>
          item.label.toLowerCase().includes(search.trim().toLowerCase()),
        )
      : series;
  const itemButton = (item: LegendSeries, expanded = false) => (
    <button
      type="button"
      aria-pressed={!hidden.has(item.id)}
      onClick={() => onToggle(item.id)}
      title={item.label}
      className={cn(
        "hover:bg-muted focus-visible:ring-ring flex min-w-0 cursor-pointer items-center gap-1.5 rounded px-1.5 py-1 text-left text-xs focus-visible:ring-2",
        expanded ? "w-full" : "max-w-[calc(100cqi_-_3rem)]",
        hidden.has(item.id) ? "text-muted-foreground" : "text-foreground",
      )}
    >
      <span
        className="size-2.5 shrink-0 rounded-xs border"
        style={{
          borderColor: item.color,
          backgroundColor: hidden.has(item.id) ? "transparent" : item.color,
        }}
      />
      <span
        className={expanded ? "break-words" : "truncate"}
        title={item.label}
      >
        {item.label}
      </span>
    </button>
  );
  return (
    <ControlledHoverCard
      open={open}
      onOpenChange={(next) => {
        setOpen(next && Boolean(overflowButton.current));
        if (!next) setSearch("");
      }}
      placement="top"
      interaction={hasHover ? "hover" : "click"}
      initialFocus={!hasHover && searchable ? expandedLegend : undefined}
      openDelay={120}
      content={
        <div
          ref={expandedLegend}
          tabIndex={-1}
          role="group"
          aria-label="All chart series"
          className="ph-no-capture flex max-h-72 w-64 flex-col gap-1 p-1"
        >
          {searchable && (
            <Input
              type="search"
              aria-label="Search series"
              placeholder="Search series"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          )}
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            {matches.map((item) => (
              <div key={item.id}>{itemButton(item, true)}</div>
            ))}
            {matches.length === 0 && (
              <p
                role="status"
                className="text-muted-foreground px-2 py-3 text-xs"
              >
                No matching series
              </p>
            )}
          </div>
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <div
          {...(hasHover
            ? getTriggerProps({ ref: container })
            : { ref: container })}
          role="group"
          aria-label="Chart legend"
          className="ph-no-capture @container relative min-w-0 shrink-0"
        >
          <div
            ref={measurementRow}
            aria-hidden="true"
            inert
            className="pointer-events-none invisible absolute inset-x-0 top-0 flex h-0 items-start gap-2 overflow-hidden"
          >
            {measuredItems.map((item) => (
              <span key={item.id} className="shrink-0">
                {itemButton(item)}
              </span>
            ))}
            <span className="shrink-0 px-1.5 py-1 text-xs">
              +{series.length}
            </span>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-2">
            {measuredItems.slice(0, visibleCount).map((item) => (
              <span key={item.id} className="min-w-0 shrink-0">
                {itemButton(item)}
              </span>
            ))}
            {series.length > visibleCount && (
              <button
                {...(hasHover
                  ? { ref: overflowButton, onClick: () => setOpen(true) }
                  : getTriggerProps({ ref: overflowButton }))}
                type="button"
                aria-label="Show all chart series"
                aria-expanded={open}
                className="text-muted-foreground hover:bg-muted shrink-0 cursor-pointer rounded px-1.5 py-1 text-xs"
              >
                +{series.length - visibleCount}
              </button>
            )}
          </div>
        </div>
      )}
    </ControlledHoverCard>
  );
}
