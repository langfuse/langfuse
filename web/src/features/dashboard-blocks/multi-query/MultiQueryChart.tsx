import { withAgentFilter } from "@/src/features/agents/lib/agentLinks";
import { useRouter } from "next/router";
import { buildBarObservationsHref } from "@/src/features/dashboard/lib/buildBarObservationsHref";
import { type MultiQueryValue } from "./multiQueryModel";
import { useDashboardAgentScope } from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import Link from "next/link";
import { DownloadIcon, TableIcon, ListIcon } from "@langfuse/icons";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { downloadChartDataCsv } from "@/src/features/widgets/chart-library/downloadChartDataCsv";
import {
  buildTableFilterHref,
  buildScoreRecordsHref,
} from "@/src/features/dashboard/lib/buildTableFilterHref";
import {
  type MultiQueryConfig,
  singleChart,
  getWidgetQueryView,
} from "@langfuse/shared/dashboards";
import { InfoHint } from "@/src/components/design-system/InfoHint/InfoHint";
import { Badge } from "@/src/components/design-system/Badge/Badge.pure";
import { DataCardActionBar } from "@/src/components/design-system/DataCardActionBar/DataCardActionBar";
import { LOG_Y_AXIS_BADGE } from "@/src/features/widgets/chart-library/supportsLogYAxis.pure";
import { cn } from "@/src/utils/tailwind";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  useMultiQueryWidget,
  type MultiQueryWidgetContext,
} from "./useMultiQueryWidget";
import { MultiQueryResultView } from "./MultiQueryResultView";
import { CoarsenedTimeBucketsHint } from "./CoarsenedTimeBucketsHint";

type ChartProps = MultiQueryWidgetContext & {
  config: MultiQueryConfig;
  actions?: DataCardActions;
  yScale?: "linear" | "symlog";
};
type MenuItem = NonNullable<DataCardActions["menu"]>[number];
const isDownload = (item: MenuItem) => item.id.startsWith("download");
const isDestructive = (item: MenuItem) =>
  item.type === "item" && item.variant === "destructive";

export function MultiQueryChart({
  config,
  actions,
  yScale,
  ...context
}: ChartProps) {
  const router = useRouter();
  const agentScope = useDashboardAgentScope();
  const callerMenu = actions?.menu ?? [];
  const active = singleChart(config);
  const runtime = useMultiQueryWidget(active, context, true);
  const capture = usePostHogClientCapture();
  const canExploreSourceRecords = Boolean(
    context.projectId && !context.fetchQuery,
  );
  // Filters that do not reach every query, e.g. a query's own environment filter winning over the dashboard's.
  const scopeNotes = runtime.plan?.warnings ?? [];
  const barChart =
    active.display.chartType === "HORIZONTAL_BAR" ||
    active.display.chartType === "VERTICAL_BAR" ||
    active.display.chartType === "BAR_TIME_SERIES";
  const hrefForRow = (row: MultiQueryValue) => {
    if (!canExploreSourceRecords || context.readPath !== "v4" || !barChart)
      return null;
    const planned = runtime.plan?.queries.find(
      (item) => item.source.id === row.queryId,
    );
    if (!planned) return null;
    const view = getWidgetQueryView(planned.source.view);
    if (agentScope && view !== "observations") return null;
    return buildBarObservationsHref({
      projectId: context.projectId,
      view,
      filters: planned.query.filters,
      dateRange: runtime.dateRange,
      tableVersion: "v4",
      dimensions: row.dimensions,
      time: row.time,
      bucketTimes: runtime.result.bucketTimes,
    });
  };
  const openBar = (row: MultiQueryValue) => {
    const href = hrefForRow(row);
    if (!href) return;
    const view = runtime.plan?.queries.find(
      (item) => item.source.id === row.queryId,
    )?.source.view;
    capture("dashboard:block_interaction", {
      blockKind: "multiQuery",
      action: "bar_open_records",
      isV4: true,
      chartType: active.display.chartType,
      hasTimeBucket: row.time !== null,
      breakdownCount: Object.keys(row.dimensions).length,
    });
    router.push(
      withAgentFilter(
        href,
        view && getWidgetQueryView(view) === "observations"
          ? agentScope
          : undefined,
      ),
    );
  };
  const plot = (
    <MultiQueryResultView
      key={active.id}
      config={runtime.config}
      runtime={runtime}
      sync={context.sync}
      yScale={yScale}
      onBarSelect={
        canExploreSourceRecords && context.readPath === "v4" && barChart
          ? openBar
          : undefined
      }
      barCanSelect={
        canExploreSourceRecords && context.readPath === "v4" && barChart
          ? (row) => hrefForRow(row) !== null
          : undefined
      }
    />
  );
  return (
    <DialogController<"data" | "sources">
      renderDialog={({ state }) =>
        state === "data" ? (
          <Dialog title={config.title} size="xxl" noCapture>
            <Dialog.Body>
              <div className="flex h-[65vh] min-h-0 flex-col">
                <MultiQueryResultView
                  config={runtime.config}
                  runtime={runtime}
                  sync={context.sync}
                  asTable
                />
              </div>
            </Dialog.Body>
          </Dialog>
        ) : (
          <Dialog title="Explore source records" noCapture>
            <Dialog.Body>
              <p className="text-muted-foreground mb-4 text-sm">
                Choose a query from {active.label}. Formulas are calculated from
                these sources and do not have their own records.
              </p>
              <div className="space-y-4">
                {active.queries.map((source) => {
                  if (
                    agentScope &&
                    (getWidgetQueryView(source.view) !== "observations" ||
                      context.readPath !== "v4")
                  )
                    return (
                      <p key={source.id}>
                        Clear the Agent filter to explore {source.label}{" "}
                        records.
                      </p>
                    );

                  if (source.view === "billable-units")
                    return (
                      <p
                        key={source.id}
                        className="text-muted-foreground text-sm"
                      >
                        {source.label} · Billing records do not have a record
                        table to explore.
                      </p>
                    );
                  const query = runtime.plan?.queries.find(
                    (item) => item.source.id === source.id,
                  )?.query;
                  if (!query)
                    return (
                      <p key={source.id}>
                        {source.label} · Fix this query configuration to explore
                        its records.
                      </p>
                    );
                  const target = source.view.startsWith("scores")
                    ? buildScoreRecordsHref(
                        context.projectId,
                        getWidgetQueryView(source.view),
                        query.filters,
                        runtime.dateRange,
                        {
                          allScoreTypes: source.view === "scores",
                          dimensions: source.dimensions.map(
                            (dimension) => dimension.field,
                          ),
                        },
                      )
                    : buildTableFilterHref(
                        context.projectId,
                        getWidgetQueryView(source.view),
                        query.filters,
                        runtime.dateRange,
                        context.readPath,
                      );
                  const missing = [...target.notApplicable.values()];
                  return (
                    <div key={source.id}>
                      <Link
                        className="font-bold underline"
                        href={withAgentFilter(target.href, agentScope)}
                      >
                        {source.label}
                      </Link>
                      {missing.length > 0 && (
                        <p className="text-muted-foreground text-sm">
                          Record-table scope differs: {missing.join("; ")}.
                        </p>
                      )}
                      {target.droppedForLength > 0 && (
                        <p className="text-muted-foreground text-sm">
                          {target.droppedForLength} filters cannot fit in the
                          record-table link.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </Dialog.Body>
          </Dialog>
        )
      }
    >
      {({ openDialog }) => (
        <section
          className="ph-no-capture bg-background group relative flex h-full min-h-0 flex-col rounded-lg border"
          aria-label={config.title}
        >
          <div
            data-card-drag-handle={actions?.draggable ? "" : undefined}
            className={cn(
              "flex shrink-0 flex-col gap-0.5 px-4 pt-3 pb-4",
              actions?.draggable && "lg:cursor-grab lg:active:cursor-grabbing",
            )}
          >
            <div className="flex min-h-5 min-w-0 items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <h3
                  className="min-w-0 truncate text-base leading-5 font-bold tracking-tight"
                  title={config.title}
                >
                  {config.title}
                </h3>
                {yScale === "symlog" && (
                  <Badge
                    color="filled"
                    text={LOG_Y_AXIS_BADGE.text}
                    title={LOG_Y_AXIS_BADGE.description}
                  />
                )}
                {scopeNotes.length > 0 ? (
                  <InfoHint
                    label="Filter scope"
                    content={scopeNotes.join(" ")}
                  />
                ) : null}
                {runtime.plan?.coarsenedTimeBuckets ? (
                  <CoarsenedTimeBucketsHint
                    coarsened={runtime.plan.coarsenedTimeBuckets}
                  />
                ) : null}
              </div>
              <div className="group-focus-within:bg-background group-hover:bg-background has-aria-expanded:bg-background pointer-events-none absolute top-2 right-3 flex rounded-sm group-focus-within:pointer-events-auto group-hover:pointer-events-auto has-aria-expanded:pointer-events-auto pointer-coarse:pointer-events-auto pointer-coarse:static [@media(hover:none)]:pointer-events-auto [@media(hover:none)]:static">
                <DataCardActionBar
                  noCapture
                  actions={{
                    ...actions,
                    // The card's own items first, downloads together, destructive items last.
                    menu: [
                      ...callerMenu.filter(
                        (item) => !isDownload(item) && !isDestructive(item),
                      ),
                      {
                        id: "result-data",
                        type: "item",
                        title: "View result data",
                        icon: TableIcon,
                        onClick: () => {
                          openDialog("data");
                          capture("dashboard:block_interaction", {
                            blockKind: "multiQuery",
                            action: "view_result_data",
                            isV4: runtime.isV4,
                          });
                        },
                      },
                      ...(canExploreSourceRecords
                        ? [
                            {
                              id: "source-records",
                              type: "item" as const,
                              title: "Explore source records",
                              icon: ListIcon,
                              onClick: () => {
                                openDialog("sources");
                                capture("dashboard:block_interaction", {
                                  blockKind: "multiQuery",
                                  action: "explore_source_records",
                                  isV4: runtime.isV4,
                                });
                              },
                            },
                          ]
                        : []),
                      ...callerMenu.filter(isDownload),
                      {
                        id: "download-csv",
                        type: "item",
                        title: "Download as CSV",
                        icon: DownloadIcon,
                        disabled: runtime.result.pending
                          ? { reason: "Chart data is still loading" }
                          : undefined,
                        onClick: () => {
                          downloadChartDataCsv(
                            runtime.result.values.map((row) => ({
                              Time: row.time ?? "",
                              Series: row.queryLabel,
                              Metric: row.metricLabel,
                              Breakdown: JSON.stringify(row.dimensions),
                              Bin: row.bin ?? "",
                              Value: row.value,
                              Unit: row.unit ?? "",
                              Evaluations: row.evaluationCount ?? "",
                            })),
                            config.title,
                          );
                          capture("dashboard:block_interaction", {
                            blockKind: "multiQuery",
                            action: "download_csv",
                            isV4: runtime.isV4,
                          });
                        },
                      },
                      ...callerMenu.filter(isDestructive),
                    ],
                  }}
                />
              </div>
            </div>
            {config.description ? (
              <p className="text-muted-foreground line-clamp-2 text-sm">
                {config.description}
              </p>
            ) : null}
          </div>
          {plot}
        </section>
      )}
    </DialogController>
  );
}
