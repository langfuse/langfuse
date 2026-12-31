import { useState } from "react";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { supportsLogYAxis } from "@/src/features/widgets/chart-library/supportsLogYAxis.pure";
import { EditorFieldRow } from "./EditorFieldRow";

/** Chart settings that depend on the chart type: histogram bins, missing table values, axis scale. */
export function MultiQueryDisplayOptions({
  tab,
  onChange,
  track,
}: {
  tab: MultiQueryTab;
  onChange: (tab: MultiQueryTab) => void;
  track: (action: string, count?: number) => void;
}) {
  const [binsDraft, setBinsDraft] = useState<string | null>(null);
  const display = (next: Partial<MultiQueryTab["display"]>) =>
    onChange({ ...tab, display: { ...tab.display, ...next } });
  return (
    <div className="flex flex-col gap-2">
      {tab.display.chartType === "HISTOGRAM" && (
        <EditorFieldRow label="Bins">
          <Input
            aria-label="Histogram bins"
            type="number"
            min={1}
            max={100}
            value={binsDraft ?? tab.display.bins ?? 10}
            onChange={({ currentTarget }) => {
              setBinsDraft(currentTarget.value);
              if (currentTarget.value !== "" && currentTarget.validity.valid) {
                display({ bins: currentTarget.valueAsNumber });
              }
            }}
            onBlur={() => setBinsDraft(null)}
          />
        </EditorFieldRow>
      )}
      {supportsLogYAxis(tab.display.chartType) && (
        <EditorFieldRow label="Y-axis scale">
          <div className="min-w-0 flex-1">
            <SelectInput
              aria-label="Y-axis scale"
              placeholder="Choose a scale"
              value={tab.display.yScale === "log" ? "log" : "linear"}
              options={[
                { value: "linear", label: "Linear" },
                { value: "log", label: "Log" },
              ]}
              onValueChange={(value) => {
                display({ yScale: value === "log" ? "log" : undefined });
                track("multi_query_y_scale_changed");
              }}
            />
          </div>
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
