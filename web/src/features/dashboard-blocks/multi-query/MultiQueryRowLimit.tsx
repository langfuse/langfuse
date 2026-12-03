import { useState } from "react";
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
  // Text being typed. Only whole numbers from 1 to 1000 reach the chart, so an empty field cannot block saving.
  const [draft, setDraft] = useState<string | null>(null);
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
          value={draft ?? tab.display.rowLimit ?? 100}
          onChange={(e) => {
            setDraft(e.target.value);
            const rowLimit = Number(e.target.value);
            if (Number.isInteger(rowLimit) && rowLimit >= 1 && rowLimit <= 1000)
              onChange({ ...tab, display: { ...tab.display, rowLimit } });
          }}
          onBlur={() => setDraft(null)}
        />
      </span>
    </label>
  );
}
