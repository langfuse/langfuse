import { TimeRangePicker } from "@/src/components/date-picker";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { useEntitlementLimit } from "@/src/features/entitlements/hooks";
import { PresetLockFooter } from "@/src/features/plan-locks/components/PresetLockFooter/PresetLockFooter";
import {
  usePresetLockedOn,
  usePresetsFooterLock,
} from "@/src/features/plan-locks/hooks";
import {
  DASHBOARD_AGGREGATION_OPTIONS,
  type TimeRange,
} from "@/src/utils/date-range-utils";

const DAY_MS = 24 * 60 * 60 * 1000;

/** Home's time range picker in the page header, limited to the plan's data history. */
export function HomeTimeRangePicker({
  timeRange,
  onTimeRangeChange,
}: {
  timeRange: TimeRange;
  onTimeRangeChange: (timeRange: TimeRange) => void;
}) {
  const lookbackLimit = useEntitlementLimit("data-access-days");
  const presetLockedOn = usePresetLockedOn();
  const presetsFooterLock = usePresetsFooterLock();

  return (
    <PageHeaderControlsPortal>
      <TimeRangePicker
        presetLockedOn={presetLockedOn}
        presetsFooter={
          presetsFooterLock && <PresetLockFooter {...presetsFooterLock} />
        }
        timeRange={timeRange}
        onTimeRangeChange={onTimeRangeChange}
        timeRangePresets={DASHBOARD_AGGREGATION_OPTIONS}
        className="my-0 max-w-full overflow-x-auto"
        triggerClassName="px-2"
        disabled={
          lookbackLimit
            ? {
                before: new Date(new Date().getTime() - lookbackLimit * DAY_MS),
              }
            : undefined
        }
      />
    </PageHeaderControlsPortal>
  );
}
