import { useState } from "react";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
// eslint-disable-next-line boundaries/dependencies, eslint-js/no-restricted-imports -- Existing standalone select trigger; migrate to InlineSelect/SelectInput later.
import { SelectDropdown } from "@/src/components/design-system/internal/SelectDropdown/SelectDropdown";

/** A select that reads as part of the sentence around it, e.g. "in the last [7 days ▾]". */
export function TopicInlineSelect<V extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: V;
  options: { value: V; label: string }[];
  onChange: (value: V) => void;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <SelectDropdown<V>
      openState={{ open, onOpenChange: setOpen }}
      aria-label={label}
      value={value}
      options={options}
      onValueChange={onChange}
    >
      {({ getTriggerProps, selectedLabel }) => (
        <button
          {...getTriggerProps()}
          className="text-foreground hover:bg-accent focus-visible:ring-ring decoration-border inline-flex items-center gap-0.5 rounded px-1 font-bold underline decoration-dotted underline-offset-4 focus-visible:ring-2 focus-visible:outline-hidden"
        >
          {selectedLabel}
          <DropdownIndicator />
        </button>
      )}
    </SelectDropdown>
  );
}
