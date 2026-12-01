import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { EditorFieldRow } from "./EditorFieldRow";

/** Chart settings that depend on the chart type: row limit, bins, missing values. */
export function MultiQueryDisplayOptions({
  tab,
  onChange,
  track,
}: {
  tab: MultiQueryTab;
  onChange: (tab: MultiQueryTab) => void;
  track: (action: string, count?: number) => void;
}) {
  const display = (next: Partial<MultiQueryTab["display"]>) =>
    onChange({ ...tab, display: { ...tab.display, ...next } });
  return (
    <div className="flex flex-col gap-3">
      <EditorFieldRow label="Row limit">
        <div className="w-16 shrink-0">
          <Input
            aria-label="Row limit"
            type="number"
            min={1}
            max={1000}
            value={tab.display.rowLimit ?? 100}
            onChange={(e) => display({ rowLimit: Number(e.target.value) })}
          />
        </div>
      </EditorFieldRow>
      {tab.display.chartType === "HISTOGRAM" && (
        <EditorFieldRow label="Bins">
          <Input
            aria-label="Histogram bins"
            type="number"
            min={1}
            max={100}
            value={tab.display.bins ?? 10}
            onChange={(e) => display({ bins: Number(e.target.value) })}
          />
        </EditorFieldRow>
      )}
      {tab.display.chartType === "PIVOT_TABLE" && (
        <EditorFieldRow label="No value">
          <div className="min-w-0 flex-1">
            <SelectInput
              aria-label="Missing breakdown values"
              placeholder="Choose visibility"
              value={tab.display.hideUnattributedRows ? "hide" : "show"}
              options={[
                { value: "show", label: "Show as Unknown" },
                { value: "hide", label: "Hide rows" },
              ]}
              onValueChange={(value) => {
                display({ hideUnattributedRows: value === "hide" });
                track("multi_query_missing_groups_changed");
              }}
            />
          </div>
        </EditorFieldRow>
      )}
    </div>
  );
}
