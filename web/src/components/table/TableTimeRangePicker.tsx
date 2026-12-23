import { TimeRangePicker } from "@/src/components/date-picker";
import { useEntitlementLimit } from "@/src/features/entitlements/hooks";
import { PresetLockFooter } from "@/src/features/plan-locks/components/PresetLockFooter/PresetLockFooter";
import {
  usePresetLockedOn,
  usePresetsFooterLock,
} from "@/src/features/plan-locks/hooks";
import {
  TABLE_AGGREGATION_OPTIONS,
  type TimeRange,
} from "@/src/utils/date-range-utils";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Time range for a tracing table. Presets run through Past 1 year, and a
 * plan's data history locks longer presets and dates on the calendar.
 */
export function TableTimeRangePicker({
  timeRange,
  setTimeRange,
  compact = false,
  header = false,
}: {
  timeRange: TimeRange;
  setTimeRange: (timeRange: TimeRange) => void;
  /** Drops the abbreviation badge so the trigger fits a filters sheet. */
  compact?: boolean;
  /** Tighter trigger padding for the page header, next to the title. */
  header?: boolean;
}) {
  const lookbackLimit = useEntitlementLimit("data-access-days");
  const presetLockedOn = usePresetLockedOn();
  const presetsFooterLock = usePresetsFooterLock();

  return (
    <TimeRangePicker
      presetLockedOn={presetLockedOn}
      presetsFooter={
        presetsFooterLock && <PresetLockFooter {...presetsFooterLock} />
      }
      timeRange={timeRange}
      onTimeRangeChange={setTimeRange}
      timeRangePresets={TABLE_AGGREGATION_OPTIONS}
      className="my-0 max-w-full overflow-x-auto"
      triggerClassName={header ? "px-2" : undefined}
      compact={compact}
      disabled={
        lookbackLimit
          ? {
              before: new Date(new Date().getTime() - lookbackLimit * DAY_MS),
            }
          : undefined
      }
    />
  );
}
