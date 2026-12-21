import { type ComponentProps } from "react";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";

export function HomeDashboardSelect({
  options,
  value,
  onValueChange,
  currentDashboardName,
  emptyMessage = "No dashboards found",
}: Pick<
  ComponentProps<typeof SelectInput<string>>,
  "options" | "value" | "onValueChange"
> & {
  currentDashboardName: string;
  emptyMessage?: string;
}) {
  return (
    <div className="w-auto max-w-60">
      <SelectInput
        options={options}
        value={value}
        onValueChange={(id) => {
          if (id === value) return;
          onValueChange(id);
        }}
        placeholder={currentDashboardName}
        search={{ placeholder: "Search dashboards..." }}
        align="end"
        dropdownWidth="wide"
        emptyMessage={emptyMessage}
        aria-label="Home dashboard"
      />
    </div>
  );
}
