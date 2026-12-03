import { createContext, useContext } from "react";
import { ListFilter } from "@langfuse/icons";
import { EventsNameFilterPopover } from "./EventsNameFilterPopover";
import { getEventsColumnName } from "../config/filter-config";
import type { CategoricalUIFilter } from "@/src/features/filters/hooks/useSidebarFilterState";

type NameColumn = "name" | "traceName";

export const EventsNameFilterContext = createContext<{
  filters: Record<NameColumn, CategoricalUIFilter | undefined>;
  tableName: string;
  resetKey: string;
  onOpen: (column: NameColumn) => void;
} | null>(null);

export function EventsNameFilterHeader({
  column: { id },
}: {
  column: { id: string };
}) {
  const context = useContext(EventsNameFilterContext);
  if (!context || (id !== "name" && id !== "traceName"))
    return getEventsColumnName(id);
  const filter = context.filters[id];
  if (!filter) return getEventsColumnName(id);

  const label = filter.label;
  return (
    <EventsNameFilterPopover
      key={context.resetKey}
      filter={filter}
      tableName={context.tableName}
      onAfterOpen={() => context.onOpen(id)}
    >
      {({ Trigger, disabled }) => (
        <Trigger asChild>
          <button
            type="button"
            disabled={disabled}
            aria-label={`Filter by ${label.toLowerCase()}`}
            className="hover:text-foreground focus-visible:ring-ring flex w-full items-center gap-1 rounded-sm text-left after:absolute after:inset-0 focus-visible:ring-2 focus-visible:outline-hidden"
          >
            <span className="truncate" title={label}>
              {label}
            </span>
            <ListFilter
              size="sm"
              color={filter.isActive ? "foreground" : "muted"}
            />
          </button>
        </Trigger>
      )}
    </EventsNameFilterPopover>
  );
}
