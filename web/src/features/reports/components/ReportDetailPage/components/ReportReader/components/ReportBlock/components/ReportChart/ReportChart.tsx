import { useMemo, useState } from "react";
import { singleChart } from "@langfuse/shared/dashboards";
import { MultiQueryResultView } from "@/src/features/dashboard-blocks/multi-query/MultiQueryResultView";
import { normalizeMultiQueryResults } from "@/src/features/dashboard-blocks/multi-query/multiQueryModel";
import { applyMultiQueryFormulas } from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import { planReportChart } from "@/src/features/reports/fns/planReportChart";
import { type ReportBlock } from "@/src/features/reports/schema";

type ChartState =
  | { type: "ready"; rows: Record<string, unknown>[][] }
  | { type: "loading" }
  | { type: "unavailable" }
  | { type: "error"; onRetry: () => void };

export function ReportChart({
  block,
  state,
}: {
  block: Extract<ReportBlock, { schema: "chart@1" }>;
  state: ChartState;
}) {
  const [hiddenSeries, setHiddenSeries] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const config = singleChart(block.props.config);
  const { plan, validationError } = useMemo(() => {
    try {
      return { plan: planReportChart(block), validationError: null };
    } catch (error) {
      return {
        plan: undefined,
        validationError:
          error instanceof Error
            ? error.message
            : "Invalid chart configuration",
      };
    }
  }, [block]);
  if (state.type === "unavailable") return <p>Chart unavailable.</p>;
  const raw = normalizeMultiQueryResults(
    plan ?? { queries: [], warnings: [] },
    plan?.queries.map((_, index) => ({
      data: state.type === "ready" ? state.rows[index] : undefined,
      isPending: state.type === "loading",
      isError: state.type === "error",
      error: null,
    })) ?? [],
  );
  return (
    <section
      className={
        config.display.chartType === "NUMBER"
          ? "flex h-32 min-w-0 flex-col"
          : "flex h-80 min-w-0 flex-col"
      }
    >
      <h3 className="mb-2 shrink-0 text-sm font-bold">{config.label}</h3>
      <MultiQueryResultView
        config={config}
        runtime={{
          plan,
          validationError,
          result: applyMultiQueryFormulas(config, raw),
          isV4: true,
          hasVisibleMetrics:
            config.queries.some(
              (query) =>
                !query.hidden && query.metrics.some((metric) => !metric.hidden),
            ) || Boolean(config.formulas?.some((formula) => !formula.hidden)),
          hiddenSeries,
          toggleSeries: (id) =>
            setHiddenSeries((current) => {
              const next = new Set(current);
              if (!next.delete(id)) next.add(id);
              return next;
            }),
          refresh: state.type === "error" ? state.onRetry : undefined,
        }}
      />
    </section>
  );
}
