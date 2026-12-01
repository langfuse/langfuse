import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { buildGatewayModelPriceBreakdown } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/components/ModelPriceTooltip/fns/buildGatewayModelPriceBreakdown";
import { formatGatewayModelPrice } from "@/src/features/ai-gateway/components/GatewayConnectionModelsPage/components/GatewayConnectionModelsTable/components/ModelPriceTooltip/fns/formatGatewayModelPrice";

export type ModelPriceTooltipProps = {
  prices: Record<string, number>;
};

/** Displays the summary input/output price with a hover breakdown of cache, reasoning, and other usage prices. */
export function ModelPriceTooltip({ prices }: ModelPriceTooltipProps) {
  const summary = formatGatewayModelPrice(prices);
  const rows = buildGatewayModelPriceBreakdown(prices);

  return (
    <CustomTooltip
      padding="uniform"
      content={
        <div className="flex min-w-44 flex-col gap-1.5 text-xs">
          <p className="text-muted-foreground border-b pb-1 font-bold">
            Prices per 1M units
          </p>
          <dl className="flex flex-col gap-1">
            {rows.map((row) => (
              <div
                key={row.key}
                className="flex items-center justify-between gap-4"
              >
                <dt
                  className="text-muted-foreground truncate"
                  title={row.label}
                >
                  {row.label}
                </dt>
                <dd className="font-mono tabular-nums">{row.formattedPrice}</dd>
              </div>
            ))}
          </dl>
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          tabIndex={0}
          className="decoration-muted-foreground/40 cursor-default font-mono text-xs tabular-nums underline decoration-dotted underline-offset-4"
        >
          {summary}
        </span>
      )}
    </CustomTooltip>
  );
}
