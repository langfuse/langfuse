import { useState } from "react";
import { singleChart } from "@langfuse/shared/dashboards";
import { DashboardMarkdown } from "@/src/features/dashboard-blocks/DashboardMarkdown";
import { MultiQueryResultView } from "@/src/features/dashboard-blocks/multi-query/MultiQueryResultView";
import { applyMultiQueryFormulas } from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import { WidgetChartCard } from "@/src/features/widgets/components/WidgetChartCard";
import { type WidgetPayload } from "../../core/widget-payload";

export function RichWidgetChart({
  payload,
  rich,
  loading,
  onRefresh,
}: {
  payload: WidgetPayload;
  rich: NonNullable<WidgetPayload["rich"]>;
  loading: boolean;
  /** Absent where the chart cannot be drawn again, e.g. in the Halo drawer. */
  onRefresh?: () => void;
}) {
  const [hiddenSeries, setHiddenSeries] = useState(() => new Set<string>());
  if (rich.definition.kind === "markdown")
    return (
      <DashboardMarkdown
        title={rich.definition.config.title}
        content={rich.definition.config.content}
      />
    );
  const config = rich.definition.config;
  const tab = singleChart(config);
  const raw = rich.result;
  if (!raw)
    return (
      <WidgetChartCard
        title={config.title}
        content={{
          type: "error",
          message: onRefresh
            ? "The chart data is missing. Refresh to load it."
            : "The chart data is missing.",
          onRetry: onRefresh,
        }}
      />
    );
  const result = applyMultiQueryFormulas(tab, raw, "v4");
  const plot = loading ? (
    <WidgetChartCard
      title={tab.label}
      content={{ type: "loading", progress: { type: "spinner" } }}
    />
  ) : (
    <div className="flex h-[440px] min-h-0 flex-col">
      <MultiQueryResultView
        config={tab}
        runtime={{
          result,
          hiddenSeries,
          toggleSeries: (id) =>
            setHiddenSeries((previous) => {
              const next = new Set(previous);
              if (!next.delete(id)) next.add(id);
              return next;
            }),
          isV4: true,
          validationError: null,
          refresh: onRefresh ?? (() => {}),
          hasVisibleMetrics:
            tab.queries.some(
              (source) =>
                !source.hidden &&
                source.metrics.some((metric) => !metric.hidden),
            ) || Boolean(tab.formulas?.some((formula) => !formula.hidden)),
          plan: { queries: [], warnings: rich.warnings ?? [] },
        }}
      />
    </div>
  );
  return (
    <section
      aria-label={config.title}
      className="bg-background ph-no-capture flex min-h-0 flex-col gap-2 rounded-lg border p-4"
    >
      <h3 className="text-base font-bold">{config.title}</h3>
      <p className="text-muted-foreground text-sm">
        {config.description || payload.timeRangeLabel}
      </p>
      {plot}
    </section>
  );
}
