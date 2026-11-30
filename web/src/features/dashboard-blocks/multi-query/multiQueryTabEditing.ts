import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { multiQueryTabUnits } from "./multiQueryFormulas";

export function nextEditorId(prefix: string, existing: { id: string }[]) {
  let index = 1;
  while (existing.some((item) => item.id === prefix + index)) index++;
  return prefix + index;
}

export function unitName(unit: string) {
  return (
    {
      USD: "US dollars",
      milliseconds: "Duration",
      integer: "Count",
      number: "Number",
      percent: "Percentage",
      "tokens/s": "Tokens per second",
    }[unit] ?? unit.charAt(0).toUpperCase() + unit.slice(1)
  );
}

export function incompatibleTabUnits(
  tab: MultiQueryTab,
  readPath: ResolvedReadPath,
) {
  if (tab.display.chartType === "PIVOT_TABLE") return [];
  const units = [
    ...new Set([...multiQueryTabUnits(tab, readPath).values()].flat()),
  ];
  return units.length > 1 ? units : [];
}
