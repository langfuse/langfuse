import { type z } from "zod";
import { type metricAggregations } from "@langfuse/shared/query";
import { singleChart } from "@langfuse/shared/dashboards";
import {
  buildWidgetExport,
  downloadWidgetJson,
  type WidgetExportSource,
} from "@/src/features/widgets/utils/import-export-utils";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import {
  Check,
  Pencil,
  CopyPlusIcon,
  Trash2,
  CopyIcon,
  FileJsonIcon,
} from "@langfuse/icons";
import { type RouterOutputs } from "@/src/utils/api";
import { DashboardBlocksContext } from "@/src/features/dashboard-blocks/dashboard-block-context";
import { MultiQueryChart } from "@/src/features/dashboard-blocks/multi-query/MultiQueryChart";
import { DashboardMarkdown } from "@/src/features/dashboard-blocks/DashboardMarkdown";
import { type DashboardWidget } from "./DashboardWidget";
import { WidgetChartCard } from "./WidgetChartCard";
import { useDashboardLogYAxis } from "./useDashboardLogYAxis";
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

function getCopyWidgetTitle(status: "idle" | "copied" | "failed"): string {
  if (status === "copied") return "Copied";
  if (status === "failed") return "Couldn't copy";
  return "Copy widget";
}

export function SavedWidgetCard({
  widget,
  ...props
}: Parameters<typeof DashboardWidget>[0] & {
  widget: Exclude<
    NonNullable<RouterOutputs["dashboardWidgets"]["get"]>,
    { invalid: true }
  > & {
    definition: NonNullable<
      Exclude<
        NonNullable<RouterOutputs["dashboardWidgets"]["get"]>,
        { invalid: true }
      >["definition"]
    >;
  };
}) {
  const router = useRouter();
  const capture = usePostHogClientCapture();
  const context = useContext(DashboardBlocksContext);
  const permission = useHasProjectAccess({
    projectId: props.projectId,
    scope: "dashboards:CUD",
  });
  const definition = widget.definition;
  const logYAxis = useDashboardLogYAxis(
    props.allowLogYAxis && definition.kind !== "markdown"
      ? singleChart(definition.config).display.chartType
      : undefined,
    definition.kind === "multiQuery"
      ? definition.config.display.yScale
      : undefined,
  );
  const markdownContainer = useRef<HTMLDivElement>(null);
  const contentSized =
    definition.kind === "markdown" && props.placement.x_size === 12;
  const placementId = props.placement.id;
  const onContentHeightChange = props.onContentHeightChange;
  useEffect(() => {
    const container = markdownContainer.current;
    if (!contentSized || !container) {
      onContentHeightChange?.(placementId, null);
      return;
    }
    const measure = () =>
      onContentHeightChange?.(
        placementId,
        Math.ceil(container.getBoundingClientRect().height),
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [contentSized, onContentHeightChange, placementId]);
  const isTextCard = definition.kind === "markdown";
  const onTextCardChange = props.onTextCardChange;
  useEffect(() => {
    onTextCardChange?.(placementId, isTextCard);
    return () => onTextCardChange?.(placementId, false);
  }, [isTextCard, onTextCardChange, placementId]);
  const chartContainer = useRef<HTMLDivElement>(null);
  const [hasEnteredViewport, setHasEnteredViewport] = useState(false);

  useEffect(() => {
    const container = chartContainer.current;
    if (definition.kind !== "multiQuery" || hasEnteredViewport || !container)
      return;
    if (typeof IntersectionObserver === "undefined") {
      setHasEnteredViewport(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setHasEnteredViewport(true);
          observer.disconnect();
        }
      },
      { rootMargin: "200px" },
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, [definition.kind, hasEnteredViewport]);

  const editable =
    permission &&
    (Boolean(context?.capabilities[definition.kind]) ||
      (!props.readOnly && props.dashboardOwner === "PROJECT"));
  const edit = () => {
    if (!context) {
      router.push(
        `/project/${props.projectId}/widgets/${widget.id}?dashboardId=${props.dashboardId}`,
      );
      return;
    }
    context.openEditor({
      kind: definition.kind,
      definition,
      ...(widget.owner === "LANGFUSE"
        ? {
            managedSource: {
              widgetId: widget.id,
              revision: widget.revision ?? 0,
            },
          }
        : { widgetId: widget.id, expectedRevision: widget.revision }),
      placementId: props.placement.id,
    });
  };
  const exportSource: WidgetExportSource = {
    ...widget,
    definition,
    metrics: widget.metrics.map((metric) => ({
      ...metric,
      agg: metric.agg as z.infer<typeof metricAggregations>,
    })),
  };
  const {
    copy: copyToClipboard,
    copyStatus,
    isCopied,
  } = useCopyToClipboard({ successDuration: 2_000 });
  const copy = async () => {
    try {
      await copyToClipboard(
        JSON.stringify(buildWidgetExport(exportSource), null, 2),
      );
      capture("dashboard:widget_copied_to_clipboard", {
        surface: "grid_menu",
        kind: "widget",
        widget_id: widget.id,
        dashboard_id: props.dashboardId,
      });
    } catch {
      // Clipboard failure is reflected inline on the menu item.
    }
  };
  const copyItemTitle = getCopyWidgetTitle(copyStatus.kind);
  const actions: DataCardActions = {
    draggable:
      !props.readOnly && permission && props.dashboardOwner === "PROJECT",
    buttons: editable
      ? [
          { id: "edit", label: "Edit widget", icon: Pencil, onClick: edit },
          ...(props.dashboardOwner === "PROJECT" && props.onDuplicateWidget
            ? [
                {
                  id: "duplicate",
                  label: "Duplicate widget",
                  icon: CopyPlusIcon,
                  onClick: () =>
                    props.onDuplicateWidget?.(props.placement, exportSource),
                },
              ]
            : []),
        ]
      : [],
    menu: [
      ...(logYAxis.menuItem
        ? [
            logYAxis.menuItem,
            { id: "log-scale-separator", type: "separator" as const },
          ]
        : []),
      {
        id: "copy",
        type: "item",
        title: copyItemTitle,
        description:
          copyStatus.kind === "failed" ? "Clipboard unavailable" : undefined,
        icon: isCopied ? Check : CopyIcon,
        onClick: () => {
          copy();
          return false;
        },
      },
      {
        id: "download-json",
        type: "item",
        title: "Download as JSON",
        icon: FileJsonIcon,
        onClick: () => {
          downloadWidgetJson(exportSource);
          capture("dashboard:widget_json_downloaded", {
            surface: "grid_menu",
            widget_id: widget.id,
            dashboard_id: props.dashboardId,
          });
        },
      },
      ...(!props.readOnly && permission && props.dashboardOwner === "PROJECT"
        ? [
            {
              id: "remove",
              type: "item" as const,
              title: "Remove widget",
              icon: Trash2,
              variant: "destructive" as const,
              onClick: () => props.onDeleteWidget(props.placement.id),
            },
          ]
        : []),
    ],
  };
  return definition.kind === "markdown" ? (
    <div
      ref={markdownContainer}
      className={contentSized ? undefined : "h-full min-h-0"}
    >
      <DashboardMarkdown
        fillContainer={!contentSized}
        title={definition.config.title}
        content={definition.config.content}
        actions={actions}
      />
    </div>
  ) : (
    <div ref={chartContainer} className="h-full min-h-0">
      {hasEnteredViewport ? (
        <MultiQueryChart
          config={definition.config}
          projectId={props.projectId}
          dateRange={props.dateRange}
          filterState={props.filterState}
          readPath={props.readPath}
          sync={props.chartSync}
          actions={actions}
          yScale={logYAxis.yScale}
        />
      ) : (
        <WidgetChartCard
          title={definition.config.title}
          description={definition.config.description}
          badge={logYAxis.badge}
          content={{ type: "loading", progress: { type: "spinner" } }}
          actions={actions}
        />
      )}
    </div>
  );
}
