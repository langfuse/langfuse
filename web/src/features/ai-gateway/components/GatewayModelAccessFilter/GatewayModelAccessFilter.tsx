import { Tabs } from "@/src/components/design-system/Tabs/Tabs";

export type GatewayModelAccessFilterValue = "all" | "available";

export type GatewayModelAccessFilterProps = {
  value: GatewayModelAccessFilterValue;
  availableCount: number;
  onChange: (value: GatewayModelAccessFilterValue) => void;
};

/** Segmented toggle between all connection models and those available to the viewer. */
export function GatewayModelAccessFilter({
  value,
  availableCount,
  onChange,
}: GatewayModelAccessFilterProps) {
  function handleValueChange(nextValue: string) {
    if (nextValue === "all" || nextValue === "available") {
      onChange(nextValue);
    }
  }

  return (
    <Tabs value={value} onValueChange={handleValueChange}>
      <Tabs.List variant="inset" size="md" aria-label="Access filter">
        <Tabs.Trigger value="all" label="All" />
        <Tabs.Trigger
          value="available"
          label="Available"
          count={availableCount}
        />
      </Tabs.List>
    </Tabs>
  );
}
