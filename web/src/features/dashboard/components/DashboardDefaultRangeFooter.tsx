import { PinIcon } from "@langfuse/icons";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import {
  DASHBOARD_AGGREGATION_OPTIONS,
  TIME_RANGES,
  formatDateRange,
  parseTimeRange,
  rangeToString,
  type TimeRange,
} from "@/src/utils/date-range-utils";

function rangeLabel(token: string) {
  const range = parseTimeRange(token, DASHBOARD_AGGREGATION_OPTIONS);
  if (!range) return token;
  if ("from" in range) return formatDateRange(range.from, range.to);
  return TIME_RANGES[range.range as keyof typeof TIME_RANGES]?.label ?? token;
}

/**
 * Time-range picker footer: saves the selected range as the range the
 * dashboard opens on, and shows the saved one.
 */
export function DashboardDefaultRangeFooter({
  timeRange,
  defaultDateRange,
  canEdit,
  isSaving,
  error,
  onChange,
}: {
  timeRange: TimeRange;
  defaultDateRange: string | null;
  canEdit: boolean;
  isSaving: boolean;
  /** Why the last save or clear failed. */
  error: string | null;
  onChange: (defaultDateRange: string | null) => void;
}) {
  const selected = rangeToString(timeRange);
  const isDefault = selected === defaultDateRange;
  return (
    <div className="mt-1 flex flex-col border-t pt-1">
      {canEdit && !isDefault && (
        <button
          type="button"
          disabled={isSaving}
          onClick={() => onChange(selected)}
          className="hover:bg-accent hover:text-accent-foreground focus-visible:ring-ring flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm focus-visible:ring-2 focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span className="bg-muted flex h-5 w-10 items-center justify-center rounded px-1.5">
            <PinIcon size="sm" />
          </span>
          <span>Set as dashboard default</span>
        </button>
      )}
      {defaultDateRange && (
        <p className="text-muted-foreground flex items-center gap-1.5 px-2 py-1.5 text-xs">
          <span>Dashboard default: {rangeLabel(defaultDateRange)}</span>
          {canEdit && (
            <InlineButton
              text="Clear"
              disabled={isSaving}
              onClick={() => onChange(null)}
            />
          )}
        </p>
      )}
      <div className="px-2">
        <FormError announce message={error} />
      </div>
    </div>
  );
}
