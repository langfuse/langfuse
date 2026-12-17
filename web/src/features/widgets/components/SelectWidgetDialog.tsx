import React, {
  type ComponentProps,
  useContext,
  useEffect,
  useRef,
} from "react";
import { DashboardBlocksContext } from "@/src/features/dashboard-blocks/dashboard-block-context";
import { api } from "@/src/utils/api";
import { type WidgetDefinition } from "@langfuse/shared/dashboards";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { HOME_DASHBOARD_PRESET_IDS } from "@langfuse/shared";
import {
  isSuggestedWidgetView,
  type ViewVersion,
} from "@langfuse/shared/query";
import { getHomePresetMetadata } from "@/src/features/dashboard/components/home-preset-registry";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { useDashboardHaloComposer } from "@/src/features/dashboard/hooks/useDashboardHaloComposer";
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

interface SelectWidgetDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  onSelectWidget: (widget: WidgetItem) => void;
  dashboardId: string;
}

export function SelectWidgetDialog({
  open,
  onOpenChange,
  projectId,
  onSelectWidget,
  dashboardId,
}: SelectWidgetDialogProps) {
  const authoring = useContext(DashboardBlocksContext);
  const capture = usePostHogClientCapture();
  const halo = useDashboardHaloComposer();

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
  // Legacy trace widgets stay listed and editable under /widgets.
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

  // An unresolved session reads as v3: wait rather than list v3 templates.
  const ready = !widgets.isPending && isResolved;
  const availability: ComponentProps<typeof AddWidgetDialog>["availability"] =
    (() => {
      // Hold the whole body until AI Features is known. Showing the prompt
      // and then removing it shifts the chart types.
      if (halo.status === "pending") return { type: "loading" };
      if (authoring?.capabilities.multiQuery) return undefined;
      if (authoring?.capabilitiesPending) return { type: "loading" };
      return {
        type: "unavailable",
        message:
          authoring?.capabilitiesError ??
          "You do not have permission to add widgets to this dashboard.",
        onRetry: authoring?.capabilitiesError
          ? authoring.retryCapabilities
          : undefined,
      };
    })();
  return (
    <AddWidgetDialog
      open={open}
      availability={availability}
      onOpenChange={onOpenChange}
      halo={
        halo.status === "ready"
          ? { openAssistant: halo.openAssistant, submit: halo.submit }
          : undefined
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
        ...(authoring?.capabilities.markdown ? [MARKDOWN_OPTION] : []),
      ]}
      onSelectChartType={(id) => {
        if (id === MARKDOWN_OPTION.id) {
          capture("dashboard:new_widget_form_open", {
            source: "add_widget_dialog",
            widgetKind: "markdown",
            dashboard_id: dashboardId,
          });
          onOpenChange(false);
          authoring?.openEditor({ kind: "markdown" });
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
        authoring?.openEditor({ kind: "multiQuery", chartType });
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
        authoring?.openEditor({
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
      onOpenList={(tab) => capture("dashboard:add_widget_tab_switch", { tab })}
    />
  );
}
