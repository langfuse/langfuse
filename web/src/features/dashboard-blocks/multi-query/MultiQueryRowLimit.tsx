import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { Input } from "@/src/components/design-system/fields/Input/Input";

/** How many breakdown rows a query returns. Applies to tables, bars, top lists and pies. */
export function MultiQueryRowLimit({
  tab,
  onChange,
}: {
  tab: MultiQueryTab;
  onChange: (tab: MultiQueryTab) => void;
}) {
  return (
    <label className="flex min-w-0 items-center gap-2 text-sm">
      <span className="text-muted-foreground">
        Breakdown row limit (1-1000)
      </span>
      <span className="w-16 shrink-0">
        <Input
          aria-label="Breakdown row limit"
          type="number"
          min={1}
          max={1000}
          value={tab.display.rowLimit ?? 100}
          onChange={(e) =>
            onChange({
              ...tab,
              display: { ...tab.display, rowLimit: Number(e.target.value) },
            })
          }
        />
      </span>
    </label>
  );
}
