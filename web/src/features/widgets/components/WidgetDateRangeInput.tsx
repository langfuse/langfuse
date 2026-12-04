import { addMinutes } from "date-fns";
import { DateRangeInput } from "@/src/components/design-system/fields/DateRangeInput/DateRangeInput";
import { useEntitlementLimit } from "@/src/features/entitlements/hooks";
import {
  DASHBOARD_AGGREGATION_OPTIONS,
  dashboardDateRangeAggregationSettings,
  getTimeRangeLabel,
  isDashboardDateRangeOptionAvailable,
  type DashboardDateRangeOptions,
} from "@/src/utils/date-range-utils";

export function WidgetDateRangeInput({
  id,
  "aria-describedby": ariaDescribedBy,
  dateRange,
  selectedOption,
  setDateRangeAndOption,
}: {
  id?: string;
  "aria-describedby"?: string;
  dateRange?: { from: Date; to: Date };
  selectedOption: DashboardDateRangeOptions;
  setDateRangeAndOption: (
    option: DashboardDateRangeOptions,
    date?: { from: Date; to: Date },
  ) => void;
}) {
  const lookbackLimit = useEntitlementLimit("data-access-days");

  const handlePresetChange = (option: DashboardDateRangeOptions) => {
    if (option === "custom") return;
    const now = new Date();
    const minutes = dashboardDateRangeAggregationSettings[option].minutes;
    if (minutes === null) return;
    setDateRangeAndOption(option, {
      from: addMinutes(now, -minutes),
      to: now,
    });
  };
  const handleCustomChange = (range: { from: Date; to: Date }) => {
    setDateRangeAndOption("custom", range);
  };

  return (
    <DateRangeInput
      id={id}
      aria-describedby={ariaDescribedBy}
      earliestDate={
        lookbackLimit === false
          ? undefined
          : addMinutes(new Date(), -lookbackLimit * 24 * 60)
      }
      value={selectedOption}
      customValue="custom"
      range={dateRange}
      presets={DASHBOARD_AGGREGATION_OPTIONS.map((option) => ({
        value: option,
        label: getTimeRangeLabel(option),
        disabled: !isDashboardDateRangeOptionAvailable({
          option,
          limitDays: lookbackLimit,
        }),
      }))}
      onPresetChange={handlePresetChange}
      onCustomChange={handleCustomChange}
    />
  );
}
