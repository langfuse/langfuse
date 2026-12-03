/* eslint-disable no-nested-ternary, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import React, { useContext, useEffect, useRef } from "react";
import { DashboardBlocksContext } from "@/src/features/dashboard-blocks/dashboard-block-context";
import { useRouter } from "next/router";
import { api } from "@/src/utils/api";
import { type WidgetDefinition } from "@langfuse/shared/dashboards";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogBody,
} from "@/src/components/ui/dialog";
import { Button } from "@/src/components/ui/button";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import startCase from "lodash/startCase";
import { getChartTypeDisplayName } from "@/src/features/widgets/chart-library/utils";
import { ChartTypeIllustration } from "@/src/features/widgets/components/ChartTypeIllustration";
import {
  HOME_DASHBOARD_PRESET_IDS,
  type HomeDashboardPresetId,
} from "@langfuse/shared";
import {
  isSuggestedWidgetView,
  type ViewVersion,
} from "@langfuse/shared/query";
import { getHomePresetMetadata } from "@/src/features/dashboard/components/home-preset-registry";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { type DashboardWidgetChartType } from "@langfuse/shared/src/db";
import { InAppAgentWidgetComposer } from "@/src/features/in-app-agent/components/InAppAgentWidgetComposer";
import { useInAppAiAgent } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import { AddWidgetDialog } from "@/src/features/dashboard-blocks/AddWidgetDialog";
import { chartOptions } from "@/src/features/dashboard-blocks/multi-query/ChartTypePicker";

const MARKDOWN_OPTION = {
  id: "markdown",
  name: "Markdown",
  illustration: "MARKDOWN",
};

function widgetIllustration(widget: WidgetItem) {
  const definition = widget.definition;
  if (definition?.kind === "markdown") return "MARKDOWN";
  if (definition?.kind !== "multiQuery") return widget.chartType;
  const config = definition.config;
  return config.display.chartType;
}

export type WidgetItem = {
  id: string;
  name: string;
  description: string;
  view: string;
  chartType: string;
  definition?: WidgetDefinition | null;
  invalid?: boolean;
  createdAt: Date;
  updatedAt: Date;
};

const rowClassName =
  "flex w-full items-center gap-4 rounded-lg border p-3 text-left hover:bg-accent/50 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

function RowIllustration({ type }: { type: string }) {
  return (
    <div className="bg-muted/40 flex h-14 w-[5.5rem] shrink-0 items-center justify-center rounded-md">
      <ChartTypeIllustration
        type={type as DashboardWidgetChartType | "CUSTOM"}
        className="h-11 w-16"
      />
    </div>
  );
}

function WidgetRow({
  widget,
  onClick,
}: {
  widget: WidgetItem;
  onClick: () => void;
}) {
  const description =
    widget.definition?.kind === "markdown" ? "" : widget.description;
  const summary = (() => {
    if (widget.invalid)
      return "Invalid configuration — repair this widget before adding it";
    if (widget.definition?.kind === "markdown") return "Markdown";
    if (widget.definition?.kind === "multiQuery") {
      const config = widget.definition.config;
      return `${config.queries.length} series`;
    }
    return `${getChartTypeDisplayName(widget.chartType as DashboardWidgetChartType)} · ${startCase(widget.view.toLowerCase())}`;
  })();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={widget.invalid}
      className={rowClassName}
    >
      <RowIllustration type={widget.chartType} />
      <div className="min-w-0 flex-1">
        <div className="truncate font-bold" title={widget.name}>
          {widget.name}
        </div>
        {description ? (
          <div
            className="text-muted-foreground truncate text-xs"
            title={description}
          >
            {description}
          </div>
        ) : null}
        <div className="text-muted-foreground/80 mt-0.5 text-xs">{summary}</div>
      </div>
    </button>
  );
}

interface SelectWidgetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  onSelectWidget: (widget: WidgetItem) => void;
  /** Adds a Langfuse Home card as a preset placement. */
  onSelectPreset?: (presetId: HomeDashboardPresetId) => void;
  dashboardId: string;
}

export function SelectWidgetDialog({
  open,
  onOpenChange,
  projectId,
  onSelectWidget,
  onSelectPreset,
  dashboardId,
}: SelectWidgetDialogProps) {
  const router = useRouter();
  const authoring = useContext(DashboardBlocksContext);
  const capture = usePostHogClientCapture();
  const { isAvailable, openAssistant, submit } = useInAppAiAgent();

  const openCapturedRef = useRef(false);
  useEffect(() => {
    if (open && !openCapturedRef.current) {
      capture("dashboard:add_widget_dialog_open", {
        dashboard_id: dashboardId,
      });
    }
    openCapturedRef.current = open;
  }, [open, dashboardId, capture]);

  // Fetch widgets (project-owned and Langfuse-maintained)
  const widgets = api.dashboardWidgets.all.useQuery(
    {
      projectId,
      orderBy: {
        column: "updatedAt",
        order: "DESC",
      },
    },
    {
      enabled: Boolean(projectId) && open,
    },
  );

  // Suggestions obey the same view allowlist the widget editor uses for new
  // definitions, so v4 users are never offered a v3 trace-based widget.
  // Legacy trace widgets stay listed and editable under /widgets. (LFE-14444)
  const { isV4, isResolved } = useReadPath();
  const suggestedVersion: ViewVersion = isV4 ? "v2" : "v1";
  const allProjectWidgets = (widgets.data?.widgets ?? []).map((widget) => ({
    ...widget,
    definition: widget.invalid ? undefined : widget.definition,
  }));
  const projectWidgets = allProjectWidgets.filter(
    (widget) =>
      widget.invalid ||
      widget.definition != null ||
      isSuggestedWidgetView(widget.view, suggestedVersion),
  );
  const hiddenWidgetCount = allProjectWidgets.length - projectWidgets.length;
  // Replaces the generic empty state when it hid every widget, so the two can
  // never contradict each other.
  const hiddenWidgetsNote =
    hiddenWidgetCount > 0
      ? `${hiddenWidgetCount} trace-based widget${hiddenWidgetCount === 1 ? "" : "s"} hidden — the Traces view is not available for new charts. Manage them under Widgets.`
      : null;

  const selectWidget = (widget: WidgetItem) => {
    capture("dashboard:widget_added", {
      kind: "project_widget",
      widget_id: widget.id,
      chart_type: widget.chartType,
      view: widget.view,
      dashboard_id: dashboardId,
    });
    onSelectWidget(widget);
    onOpenChange(false);
  };

  if (authoring?.capabilities.multiQuery) {
    // An unresolved session reads as v3: wait rather than list v3 templates.
    const ready = !widgets.isPending && isResolved;
    return (
      <AddWidgetDialog
        open={open}
        onOpenChange={onOpenChange}
        composer={
          isAvailable && (
            <InAppAgentWidgetComposer
              onSubmitted={() => onOpenChange(false)}
              openAssistant={openAssistant}
              submit={submit}
            />
          )
        }
        chartTypes={[
          ...chartOptions
            // The editor offers bars over time as a switch on the bar chart.
            .filter((option) => option.value !== "BAR_TIME_SERIES")
            .map((option) => ({
              id: option.value,
              name: option.label,
              illustration: option.value,
            })),
          ...(authoring.capabilities.markdown ? [MARKDOWN_OPTION] : []),
        ]}
        onSelectChartType={(id) => {
          if (id === MARKDOWN_OPTION.id) {
            capture("dashboard:new_widget_form_open", {
              source: "add_widget_dialog",
              widgetKind: "markdown",
              dashboard_id: dashboardId,
            });
            onOpenChange(false);
            authoring.openEditor({ kind: "markdown" });
            return;
          }
          const chartType = chartOptions.find(
            (option) => option.value === id,
          )?.value;
          if (!chartType) return;
          capture("dashboard:new_widget_form_open", {
            source: "add_widget_dialog",
            widgetKind: "chart",
            chartType,
            dashboard_id: dashboardId,
          });
          onOpenChange(false);
          authoring.openEditor({ kind: "multiQuery", chartType });
        }}
        templates={
          ready
            ? HOME_DASHBOARD_PRESET_IDS.map((presetId) => {
                const meta = getHomePresetMetadata(presetId, suggestedVersion);
                return { id: presetId, ...meta };
              })
            : undefined
        }
        widgets={
          ready && !widgets.isError
            ? projectWidgets.map((widget) => ({
                id: widget.id,
                name: widget.name,
                description:
                  widget.definition?.kind === "markdown"
                    ? ""
                    : widget.description,
                illustration: widgetIllustration(widget as WidgetItem),
                disabled: widget.invalid,
              }))
            : undefined
        }
        error={widgets.error?.message}
        onSelectTemplate={(id) => {
          const presetId = HOME_DASHBOARD_PRESET_IDS.find(
            (preset) => preset === id,
          );
          if (!presetId) return;
          capture("dashboard:widget_added", {
            kind: "home_preset",
            preset_id: presetId,
            dashboard_id: dashboardId,
          });
          onOpenChange(false);
          authoring.openEditor({
            kind: "multiQuery",
            preset: {
              source: { placementId: "", presetId },
              selection: {},
              template: true,
            },
          });
        }}
        onSelectWidget={(id) => {
          const widget = projectWidgets.find((item) => item.id === id);
          if (widget) selectWidget(widget as WidgetItem);
        }}
        onTabChange={(tab) =>
          capture("dashboard:add_widget_tab_switch", { tab })
        }
      />
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>Add widget</DialogTitle>
        </DialogHeader>

        <DialogBody>
          {/* !isResolved: an unresolved session reads as v3, which would
              briefly offer the unfiltered list to a v4 user. */}
          {widgets.isPending || !isResolved ? (
            <div className="py-8 text-center">Loading widgets...</div>
          ) : widgets.isError ? (
            <div className="text-destructive py-8 text-center">
              Error: {widgets.error.message}
            </div>
          ) : (
            <div className="flex flex-col gap-3 p-1">
              {isAvailable && (
                <InAppAgentWidgetComposer
                  onSubmitted={() => onOpenChange(false)}
                  openAssistant={openAssistant}
                  submit={submit}
                />
              )}
              <button
                type="button"
                onClick={() => {
                  capture("dashboard:new_widget_form_open", {
                    source: "add_widget_dialog",
                    dashboard_id: dashboardId,
                  });
                  router.push(
                    `/project/${projectId}/widgets/new?dashboardId=${dashboardId}`,
                  );
                }}
                className={`${rowClassName} border-dashed`}
              >
                <RowIllustration type="CUSTOM" />
                <div className="min-w-0 flex-1">
                  <div className="font-bold">New chart</div>
                  <div className="text-muted-foreground text-xs">
                    Pick a data view, metrics, and chart type from scratch
                  </div>
                </div>
              </button>

              <Tabs
                // Open on the project tab when it has something to say — a
                // hidden-widget note included, so it is not missed.
                defaultValue={
                  projectWidgets.length > 0 || hiddenWidgetsNote
                    ? "project"
                    : "home-cards"
                }
                onValueChange={(tab) =>
                  capture("dashboard:add_widget_tab_switch", { tab })
                }
              >
                <Tabs.List variant="inset" size="md">
                  <Tabs.Trigger
                    value="project"
                    label={`Your widgets (${projectWidgets.length})`}
                  />
                  {onSelectPreset && (
                    <Tabs.Trigger
                      value="home-cards"
                      label={`Home cards (${HOME_DASHBOARD_PRESET_IDS.length})`}
                    />
                  )}
                </Tabs.List>
                <div className="mt-2">
                  <Tabs.Content value="project">
                    <div className="flex max-h-[360px] flex-col gap-2 overflow-y-auto p-1">
                      {projectWidgets.map((widget) => (
                        <WidgetRow
                          key={widget.id}
                          widget={widget as WidgetItem}
                          onClick={() => selectWidget(widget as WidgetItem)}
                        />
                      ))}
                      {projectWidgets.length === 0 ? (
                        <div className="text-muted-foreground py-8 text-center text-sm">
                          {hiddenWidgetsNote ??
                            "No saved widgets in this project yet — build one with Custom Chart."}
                        </div>
                      ) : hiddenWidgetsNote ? (
                        <div className="text-muted-foreground px-1 py-2 text-xs">
                          {hiddenWidgetsNote}
                        </div>
                      ) : null}
                    </div>
                  </Tabs.Content>
                </div>
                {onSelectPreset && (
                  <div className="mt-2">
                    <Tabs.Content value="home-cards">
                      <div className="flex max-h-[360px] flex-col gap-2 overflow-y-auto p-1">
                        {HOME_DASHBOARD_PRESET_IDS.map((presetId) => {
                          const meta = getHomePresetMetadata(
                            presetId,
                            suggestedVersion,
                          );
                          return (
                            <button
                              key={presetId}
                              type="button"
                              onClick={() => {
                                capture("dashboard:widget_added", {
                                  kind: "home_preset",
                                  preset_id: presetId,
                                  dashboard_id: dashboardId,
                                });
                                onOpenChange(false);
                                onSelectPreset(presetId);
                              }}
                              className={rowClassName}
                            >
                              <RowIllustration type={meta.illustration} />
                              <div className="min-w-0 flex-1">
                                <div
                                  className="truncate font-bold"
                                  title={meta.name}
                                >
                                  {meta.name}
                                </div>
                                <div
                                  className="text-muted-foreground truncate text-xs"
                                  title={meta.description}
                                >
                                  {meta.description}
                                </div>
                                <div className="text-muted-foreground/80 mt-0.5 text-xs">
                                  Home card · fixed configuration
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </Tabs.Content>
                  </div>
                )}
              </Tabs>
            </div>
          )}
        </DialogBody>

        <DialogFooter className="mt-4">
          <Button onClick={() => onOpenChange(false)} variant="outline">
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
