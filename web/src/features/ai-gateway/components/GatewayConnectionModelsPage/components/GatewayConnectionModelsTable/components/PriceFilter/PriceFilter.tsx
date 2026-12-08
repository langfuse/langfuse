import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import type { GatewayModelPriceFilter } from "@/src/features/ai-gateway/types/gatewayModelPrice";

export type PriceFilterProps = {
  value: GatewayModelPriceFilter;
  unpricedCount: number;
  onChange: (value: GatewayModelPriceFilter) => void;
};

/** Segmented toggle between all connection models and those missing a price. */
export function PriceFilter({
  value,
  unpricedCount,
  onChange,
}: PriceFilterProps) {
  function handleValueChange(nextValue: string) {
    if (nextValue === "all" || nextValue === "unpriced") {
      onChange(nextValue);
    }
  }

  return (
    <Tabs value={value} onValueChange={handleValueChange}>
      <Tabs.List variant="inset" size="md" aria-label="Price filter">
        <Tabs.Trigger value="all" label="All" />
        {unpricedCount > 0 ? (
          <Tabs.Trigger value="unpriced" title={`No price (${unpricedCount})`}>
            <span>No price</span>
            <Badge color="warning" size="sm" text={String(unpricedCount)} />
          </Tabs.Trigger>
        ) : (
          <Tabs.Trigger value="unpriced" label="No price" count={0} />
        )}
      </Tabs.List>
    </Tabs>
  );
}
