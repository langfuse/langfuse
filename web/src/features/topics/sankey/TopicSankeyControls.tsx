import { useState } from "react";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { FloatingController } from "@/src/components/design-system/FloatingController/FloatingController";
import { SortableList } from "@/src/components/design-system/SortableList/SortableList";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

export type SankeyColumn = { facetId: string; name: string; shown: boolean };

/** Grouped or flat bars, and which facets become columns in which order. */
export function TopicSankeyControls({
  columns,
  maxShown,
  onColumnsChange,
  grouped,
  onGroupedChange,
}: {
  columns: SankeyColumn[];
  /** The most columns the chart draws. */
  maxShown: number;
  onColumnsChange: (columns: SankeyColumn[]) => void;
  /** Left out when no facet of the map has groups. */
  grouped?: boolean;
  onGroupedChange: (grouped: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const shownCount = columns.filter((column) => column.shown).length;
  return (
    <div className="ph-no-capture text-muted-foreground flex items-center justify-end gap-4 text-sm">
      {grouped !== undefined && (
        <span className="flex items-center gap-2">
          Topics
          <Tabs
            value={grouped ? "grouped" : "flat"}
            onValueChange={(value) => onGroupedChange(value === "grouped")}
          >
            <Tabs.List variant="inset" size="sm" aria-label="Topic grouping">
              <Tabs.Trigger value="grouped" label="Grouped" />
              <Tabs.Trigger value="flat" label="Flat" />
            </Tabs.List>
          </Tabs>
        </span>
      )}
      <FloatingController
        open={open}
        onOpenChange={setOpen}
        interaction="click"
        placement="bottom-end"
        isScrollable
        renderContent={(floatingProps) => (
          <div
            {...floatingProps}
            aria-label="Facets shown as columns"
            className="bg-popover text-popover-foreground z-50 flex max-h-[min(32rem,var(--available-height,32rem))] w-80 max-w-[calc(100vw-2rem)] flex-col gap-2 overflow-y-auto rounded-lg border p-3 text-sm shadow-md"
          >
            <span className="text-muted-foreground text-xs">
              Drag to set the order from left to right.
            </span>
            <SortableList
              items={columns}
              getId={(column) => column.facetId}
              getLabel={(column) => column.name}
              aria-label="Facet columns"
              gap="sm"
              onReorder={(from, to) => {
                const next = [...columns];
                const [moved] = next.splice(from, 1);
                next.splice(to, 0, moved);
                onColumnsChange(next);
              }}
              renderItem={(column) => (
                <label className="flex h-8 items-center justify-between gap-3">
                  <span className="truncate" title={column.name}>
                    {column.name}
                  </span>
                  <Switch
                    size="sm"
                    checked={column.shown}
                    // A flow needs two columns; the chart draws at most maxShown.
                    disabled={
                      column.shown ? shownCount <= 2 : shownCount >= maxShown
                    }
                    onCheckedChange={(shown) =>
                      onColumnsChange(
                        columns.map((each) =>
                          each.facetId === column.facetId
                            ? { ...each, shown }
                            : each,
                        ),
                      )
                    }
                  />
                </label>
              )}
            />
          </div>
        )}
      >
        {({ getTriggerProps }) => (
          <button
            {...getTriggerProps()}
            type="button"
            className="text-foreground hover:bg-accent focus-visible:ring-ring inline-flex h-6 items-center gap-1.5 rounded-sm border px-2 text-xs font-bold whitespace-nowrap focus-visible:ring-2 focus-visible:outline-hidden"
          >
            Facets: {shownCount} of {columns.length}
            <DropdownIndicator />
          </button>
        )}
      </FloatingController>
    </div>
  );
}
