import { MultiSelectTagInput } from "@/src/components/design-system/fields/MultiSelectTagInput/MultiSelectTagInput";

export function EnvironmentSelect({
  label = "Env",
  value,
  options,
  onValueChange,
}: {
  label?: string;
  value: string[];
  options: string[];
  onValueChange: (value: string[]) => void;
}) {
  const available = [...new Set([...options, ...value])];
  const allSelected = available.every((option) => value.includes(option));
  const selectAllLabel = allSelected ? "Deselect All" : "Select All";

  return (
    <div className="w-fit max-w-[min(100%,20rem)] min-w-0">
      <MultiSelectTagInput
        noCapture
        aria-label="Environment"
        value={value}
        onValueChange={onValueChange}
        options={available.map((option) => ({
          value: option,
          label: option === "" ? "(empty)" : option,
        }))}
        prefix={{ label, appearance: "inline" }}
        sizing="compact"
        placeholder="All environments"
        searchPlaceholder="Environment"
        emptyMessage="No results found."
        selectAllLabel={available.length > 0 ? selectAllLabel : undefined}
        dropdownWidth="wide"
      />
    </div>
  );
}
