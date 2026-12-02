import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { ControlledMultiSelectInput } from "@/src/components/design-system/fields/ControlledMultiSelectInput/ControlledMultiSelectInput";

export type GatewaySubjectFilterOption = {
  value: string;
  label: string;
  secondaryLabel?: string;
};

export type GatewaySubjectFilterDropdownProps = {
  ariaLabel: string;
  placeholder: string;
  searchPlaceholder: string;
  emptyMessage: string;
  value: string[];
  selectedLabel: string;
  options: GatewaySubjectFilterOption[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  search: string;
  onSearchChange: (search: string) => void;
  onChange: (value: string[]) => void;
  /** Disables the dropdown and explains why on hover (e.g. Enterprise-only groups). */
  disabledReason?: string;
};

/** Searchable multi-select dropdown filter for users or groups inside AI Gateway table toolbars. */
export function GatewaySubjectFilterDropdown({
  ariaLabel,
  placeholder,
  searchPlaceholder,
  emptyMessage,
  value,
  selectedLabel,
  options,
  open,
  onOpenChange,
  search,
  onSearchChange,
  onChange,
  disabledReason,
}: GatewaySubjectFilterDropdownProps) {
  const input = (
    <ControlledMultiSelectInput
      aria-label={ariaLabel}
      value={value}
      options={options}
      onValueChange={onChange}
      placeholder={placeholder}
      selectedLabel={selectedLabel}
      searchPlaceholder={searchPlaceholder}
      emptyMessage={emptyMessage}
      disabled={disabledReason !== undefined}
      openState={{ open, onOpenChange }}
      searchState={{ value: search, onValueChange: onSearchChange }}
    />
  );

  return (
    <div className="w-44 shrink-0">
      {disabledReason !== undefined ? (
        <DisabledActionTooltip label={disabledReason} isFullWidth>
          {input}
        </DisabledActionTooltip>
      ) : (
        input
      )}
    </div>
  );
}
