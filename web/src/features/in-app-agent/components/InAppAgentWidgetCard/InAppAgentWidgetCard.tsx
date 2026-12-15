import { ErrorBoundary } from "@sentry/nextjs";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { type WidgetPayload } from "@/src/features/mcp/core/widget-payload";
import { RichWidgetChart } from "@/src/features/mcp/views/widget/RichWidgetChart";
import { toChartProps } from "@/src/features/mcp/views/widget/toChartProps";

const tryChartProps = (payload: WidgetPayload) => {
  try {
    return toChartProps(payload);
  } catch {
    return undefined;
  }
};

const STALE_CARD = (
  <WidgetChartCard
    title="Widget unavailable"
    content={{
      type: "error",
      message:
        "This chart was drawn by an older version and can no longer be shown.",
    }}
  />
);

/**
 * A `renderWidget` result drawn from its `_meta.widget` with the dashboard's
 * chart card. It is static: the chart is what the model's call returned.
 */
export function InAppAgentWidgetCard({ payload }: { payload: WidgetPayload }) {
  return (
    // Chart rows are project data: keep them out of session replay.
    <div className="text-foreground ph-no-capture my-1.5 min-w-0">
      <ErrorBoundary fallback={() => STALE_CARD}>
        <WidgetChart payload={payload} />
      </ErrorBoundary>
    </div>
  );
}

function WidgetChart({ payload }: { payload: WidgetPayload }) {
  if (payload.rich) {
    return (
      <RichWidgetChart payload={payload} rich={payload.rich} loading={false} />
    );
  }

  const chartProps = tryChartProps(payload);
  if (!chartProps) {
    return STALE_CARD;
  }

  return (
    <WidgetChartCard
      {...chartProps}
      title={payload.name}
      description={payload.description || payload.timeRangeLabel}
    />
  );
}
