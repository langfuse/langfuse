"use client";

import { type ReactNode, useState } from "react";
import { useMediaQuery } from "react-responsive";

import { ControlledHoverCard } from "@/src/components/design-system/ControlledHoverCard/ControlledHoverCard";
import { CHART_TRANSITION_DURATION } from "@/src/components/design-system/charts/constants";
import { getPlainTextFromReactNode } from "@/src/utils/react-node-plain-text";
import { cn } from "@/src/utils/tailwind";
import { OverflowList } from "@/src/components/design-system/OverflowList/OverflowList";

export type ChartLegendItem = {
  id: string;
  // eslint-disable-next-line @repo/no-node-slot-props
  label: ReactNode;
  color: string;
  // eslint-disable-next-line @repo/no-node-slot-props
  value?: { label: string; value: ReactNode };
  muted?: boolean;
  action?: {
    label: string;
    pressed: boolean;
    onClick: () => void;
  };
};

const LEGEND_PADDING = "min-w-0 shrink-0 px-4 pt-4";

function LegendItem({
  item,
  inList = false,
}: {
  item: ChartLegendItem;
  /** A full-width row of the overflow list; long labels wrap. */
  inList?: boolean;
}) {
  const plainTextLabel =
    typeof item.label === "string"
      ? item.label
      : getPlainTextFromReactNode(item.label);
  const plainTextValue = item.value
    ? getPlainTextFromReactNode(item.value.value)
    : undefined;
  const title = `${plainTextLabel ?? ""}${
    item.value && plainTextValue
      ? ` (${item.value.label}: ${plainTextValue})`
      : ""
  }`;
  const swatch = (
    <div
      className="h-2 w-2 shrink-0 rounded-[2px]"
      style={{ backgroundColor: item.color }}
    />
  );
  const content = (
    <>
      {inList ? (
        <span className="flex h-lh shrink-0 items-center">{swatch}</span>
      ) : (
        swatch
      )}
      <span
        className={cn(
          "text-muted-foreground",
          inList ? "min-w-0 break-words" : "truncate",
        )}
        title={title || undefined}
      >
        {item.label}
        {item.value !== undefined ? (
          <>
            {" "}
            ({item.value.label}: {item.value.value})
          </>
        ) : null}
      </span>
    </>
  );
  const className = cn(
    "flex min-w-0 gap-1.5 text-xs transition-opacity",
    inList
      ? "w-full items-start rounded-sm px-2 py-0.5 text-left"
      : "max-w-full items-center whitespace-nowrap",
    item.muted && "opacity-40",
  );

  return item.action ? (
    <button
      type="button"
      onClick={item.action.onClick}
      className={cn(
        className,
        "cursor-pointer",
        inList ? "hover:bg-muted" : "hover:opacity-80",
      )}
      style={{ transitionDuration: CHART_TRANSITION_DURATION }}
      aria-pressed={item.action.pressed}
      aria-label={item.action.label}
    >
      {content}
    </button>
  ) : (
    <div
      className={className}
      style={{ transitionDuration: CHART_TRANSITION_DURATION }}
    >
      {content}
    </div>
  );
}

type ChartLegendSelection = {
  allSelected: boolean;
  onAllSelectedChange: (selected: boolean) => void;
};

function LegendOverflow({
  hiddenItems,
  selection,
}: {
  hiddenItems: readonly ChartLegendItem[];
  selection?: ChartLegendSelection;
}) {
  const [open, setOpen] = useState(false);
  const hasHover = useMediaQuery({ query: "(hover: hover)" });
  return (
    <ControlledHoverCard
      open={open}
      onOpenChange={setOpen}
      interaction={hasHover ? "hover" : "click"}
      openDelay={120}
      content={
        <div
          role="group"
          aria-label="Additional series"
          className="ph-no-capture flex max-h-72 w-64 flex-col p-1"
        >
          <div className="text-muted-foreground px-2 pt-1.5 pb-1 text-xs font-bold">
            Additional series
          </div>
          <div className="min-h-0 overflow-y-auto overscroll-contain">
            {selection && (
              <>
                <button
                  type="button"
                  className="hover:bg-muted w-full cursor-pointer rounded-sm px-2 py-0.5 text-left text-xs"
                  onClick={() =>
                    selection.onAllSelectedChange(!selection.allSelected)
                  }
                >
                  {selection.allSelected ? "Deselect all" : "Select all"}
                </button>
                <div role="separator" className="bg-border -mx-1 my-1 h-px" />
              </>
            )}
            {hiddenItems.map((item) => (
              <LegendItem key={item.id} item={item} inList />
            ))}
          </div>
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground shrink-0 text-xs"
          aria-label={`Show ${hiddenItems.length} additional series`}
          {...getTriggerProps(hasHover ? { onClick: () => setOpen(true) } : {})}
        >
          +{hiddenItems.length}
        </button>
      )}
    </ControlledHoverCard>
  );
}

export function ChartLegend({
  items,
  selection,
}: {
  items: ChartLegendItem[];
  selection?: ChartLegendSelection;
}) {
  return (
    <div className={cn(LEGEND_PADDING, "flex justify-center")}>
      <OverflowList
        alignment="center"
        additionalOverflowCount={0}
        spacing="comfortable"
        items={items}
        getKey={(item) => item.id}
        renderItem={(item, { getItemProps }) => (
          <span {...getItemProps()}>
            <LegendItem item={item} />
          </span>
        )}
        renderOverflow={({ hiddenItems }) => (
          <LegendOverflow hiddenItems={hiddenItems} selection={selection} />
        )}
      />
    </div>
  );
}
