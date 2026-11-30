import { useState } from "react";
import { singleChart, flattenMultiQueryTab } from "@langfuse/shared/dashboards";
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
  onRefresh: () => void;
}) {
  const [hiddenByTab, setHiddenByTab] = useState<Record<string, Set<string>>>(
    {},
  );
  if (rich.definition.kind === "markdown")
    return (
      <DashboardMarkdown
        title={rich.definition.config.title}
        content={rich.definition.config.content}
      />
    );
  if (rich.charts && rich.charts.length > 1)
    return (
      <div className="flex flex-col gap-4">
        {rich.charts.map((chart, index) => (
          <RichWidgetChart
            key={index}
            payload={payload}
            loading={loading}
            onRefresh={onRefresh}
            rich={{
              ...rich,
              definition: {
                version: 2,
                kind: "multiQuery",
                config: chart.config,
              },
              charts: undefined,
              result: chart.result,
              warnings: chart.warnings,
            }}
          />
        ))}
      </div>
    );
  if (rich.definition.version === 1 && rich.definition.config.tabs.length > 1)
    return (
      <WidgetChartCard
        title={rich.definition.config.title}
        content={{
          type: "error",
          message: "Refresh to display each saved chart separately.",
          onRetry: onRefresh,
        }}
      />
    );
  const config =
    rich.definition.version === 1
      ? flattenMultiQueryTab(
          rich.definition.config,
          rich.definition.config.tabs[0]!,
        )
      : rich.definition.config;
  const tab = singleChart(config);
  const raw = rich.result;
  if (!raw)
    return (
      <WidgetChartCard
        title={config.title}
        content={{
          type: "error",
          message: "The chart data is missing. Refresh to load it.",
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
          hiddenSeries: hiddenByTab[tab.id] ?? new Set(),
          toggleSeries: (id) =>
            setHiddenByTab((previous) => {
              const next = new Set(previous[tab.id]);
              if (!next.delete(id)) next.add(id);
              return { ...previous, [tab.id]: next };
            }),
          isV4: true,
          validationError: null,
          refresh: onRefresh,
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
