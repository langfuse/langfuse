import { Switch } from "@/src/components/design-system/Switch/Switch";
import { useId, useRef, useState, type KeyboardEvent } from "react";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { CheckIcon } from "@langfuse/icons";
import { Button } from "@/src/components/ui/button";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { PopoverController } from "@/src/components/ui/popover";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { ChartTypeIllustration } from "@/src/features/widgets/components/ChartTypeIllustration";
import { dashboardWidgetChartTypeIcons } from "@/src/features/widgets/chart-library/chartTypeIcons";
import { cn } from "@/src/utils/tailwind";
const chartOptions = [
  { value: "VERTICAL_BAR", label: "Bar chart" },
  { value: "HORIZONTAL_BAR", label: "Top list" },
  { value: "LINE_TIME_SERIES", label: "Line chart" },
  { value: "AREA_TIME_SERIES", label: "Area chart" },
  { value: "BAR_TIME_SERIES", label: "Bars over time" },
  { value: "PIVOT_TABLE", label: "Table" },
  { value: "PIE", label: "Pie chart" },
  { value: "NUMBER", label: "Big number" },
  { value: "HISTOGRAM", label: "Histogram" },
] satisfies {
  value: MultiQueryTab["display"]["chartType"];
  label: string;
}[];

/** The one-row toggle: short names, and one "Bar" for both bar charts. */
const fieldOptions = [
  { value: "VERTICAL_BAR", label: "Bar" },
  { value: "HORIZONTAL_BAR", label: "Top list" },
  { value: "LINE_TIME_SERIES", label: "Line" },
  { value: "AREA_TIME_SERIES", label: "Area" },
  { value: "PIVOT_TABLE", label: "Table" },
  { value: "PIE", label: "Pie" },
  { value: "NUMBER", label: "Big number" },
  { value: "HISTOGRAM", label: "Histogram" },
] satisfies {
  value: MultiQueryTab["display"]["chartType"];
  label: string;
}[];

export function ChartTypePicker({
  value,
  onValueChange,
  onOpenChartType,
  field = false,
}: {
  value: MultiQueryTab["display"]["chartType"];
  onValueChange: (value: MultiQueryTab["display"]["chartType"]) => void;
  onOpenChartType?: () => void;
  /** List every chart type by name instead of a dropdown. */
  field?: boolean;
}) {
  const selectedIndex = Math.max(
    0,
    chartOptions.findIndex((option) => option.value === value),
  );
  const [focusedIndex, setFocusedIndex] = useState(selectedIndex);
  const overTimeId = useId();
  const tiles = useRef<(HTMLButtonElement | null)[]>([]);
  const Icon = dashboardWidgetChartTypeIcons[value];
  const moveFocus = (
    event: KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    let next = index;
    const column = index % 3;
    if (event.key === "ArrowLeft") next = column > 0 ? index - 1 : index;
    else if (event.key === "ArrowRight")
      next = column < 2 ? Math.min(index + 1, chartOptions.length - 1) : index;
    else if (event.key === "ArrowUp") next = Math.max(column, index - 3);
    else if (event.key === "ArrowDown")
      next = index + 3 < chartOptions.length ? index + 3 : index;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = chartOptions.length - 1;
    else return;
    event.preventDefault();
    setFocusedIndex(next);
    tiles.current[next]?.focus();
  };
  if (field) {
    // Bars by group and bars over time are one choice; a switch sets the axis.
    const barOverTime = value === "BAR_TIME_SERIES";
    const shown = barOverTime ? "VERTICAL_BAR" : value;
    const select = (next: string) => {
      const option = fieldOptions.find((item) => item.value === next);
      if (option && option.value !== shown) onValueChange(option.value);
    };
    return (
      <div className="@container flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        {/* One row needs about 600px with icons; narrower columns drop them. */}
        <div className="hidden @2xl:block">
          <Tabs value={shown} onValueChange={select} activationMode="manual">
            <Tabs.List variant="inset" size="sm" aria-label="Chart type">
              {fieldOptions.map((option) => (
                <Tabs.Trigger
                  key={option.value}
                  value={option.value}
                  label={option.label}
                  icon={dashboardWidgetChartTypeIcons[option.value]}
                />
              ))}
            </Tabs.List>
          </Tabs>
        </div>
        <div className="@2xl:hidden">
          <Tabs value={shown} onValueChange={select} activationMode="manual">
            <Tabs.List variant="inset" size="sm" aria-label="Chart type">
              {fieldOptions.map((option) => (
                <Tabs.Trigger
                  key={option.value}
                  value={option.value}
                  label={option.label}
                />
              ))}
            </Tabs.List>
          </Tabs>
        </div>
        {shown === "VERTICAL_BAR" && (
          <label
            htmlFor={overTimeId}
            className="text-muted-foreground flex cursor-pointer items-center gap-1.5 text-xs"
          >
            <Switch
              id={overTimeId}
              size="sm"
              checked={barOverTime}
              onCheckedChange={(checked) =>
                onValueChange(checked ? "BAR_TIME_SERIES" : "VERTICAL_BAR")
              }
            />
            Over time
          </label>
        )}
      </div>
    );
  }
  return (
    <PopoverController
      align="end"
      disabled={false}
      modal={false}
      ariaLabel="Chart type"
      contentClassName="ph-no-capture w-[21rem] min-w-0 max-w-[calc(100vw-1rem)] p-2"
      onOpenChange={(open) => {
        if (!open) return;
        setFocusedIndex(selectedIndex);
        onOpenChartType?.();
      }}
      onOpenAutoFocus={(event) => {
        event.preventDefault();
        tiles.current[selectedIndex]?.focus();
      }}
      renderContent={({ closePopover }) => (
        <div
          role="group"
          aria-label="Chart types"
          className="grid min-w-0 grid-cols-3 gap-1"
        >
          {chartOptions.map((option, index) => (
            <Button
              variant="ghost"
              key={option.value}
              ref={(element) => {
                tiles.current[index] = element;
              }}
              type="button"
              aria-pressed={value === option.value}
              tabIndex={focusedIndex === index ? 0 : -1}
              onFocus={() => setFocusedIndex(index)}
              onKeyDown={(event) => moveFocus(event, index)}
              onClick={() => {
                if (value !== option.value) onValueChange(option.value);
                closePopover();
              }}
              className={cn(
                "hover:bg-accent/60 relative h-auto min-w-0 flex-col gap-1 px-1 py-2 text-center",
                value === option.value && "bg-accent",
              )}
            >
              <ChartTypeIllustration
                type={option.value}
                className="h-10 w-16 [--color-primary:hsl(var(--chart-1))] [--primary:var(--chart-1)]"
              />
              <span className="flex min-h-8 items-center justify-center text-xs leading-4 font-medium whitespace-normal">
                {option.label}
              </span>
              {value === option.value ? (
                <span className="absolute top-1 right-1">
                  <CheckIcon size="sm" aria-hidden />
                </span>
              ) : null}
            </Button>
          ))}
        </div>
      )}
    >
      {({ Trigger }) => (
        <Trigger
          type="button"
          aria-label="Chart type"
          className="hover:bg-accent text-foreground-secondary hover:text-foreground focus-visible:ring-ring inline-flex min-h-7 max-w-full items-center gap-1.5 rounded px-1.5 text-left text-sm focus-visible:ring-2 focus-visible:outline-hidden"
        >
          <Icon size="base" aria-hidden />
          <span
            className="min-w-0 truncate"
            title={chartOptions[selectedIndex]!.label}
          >
            {chartOptions[selectedIndex]!.label}
          </span>
          <DropdownIndicator />
        </Trigger>
      )}
    </PopoverController>
  );
}
