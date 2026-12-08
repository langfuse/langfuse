import { type z } from "zod";
import { type metricAggregations } from "@langfuse/shared/query";
import {
  buildWidgetExport,
  downloadWidgetJson,
  type WidgetExportSource,
} from "@/src/features/widgets/utils/import-export-utils";
import { copyTextToClipboard } from "@/src/utils/clipboard";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import {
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
import { type DataCardActions } from "@/src/components/design-system/DataCard/DataCard";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useCanAuthorDashboardWidgets } from "@/src/features/feature-flags/hooks/useCanAuthorDashboardWidgets";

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
  const authoring = useCanAuthorDashboardWidgets(props.projectId);
  const permission = useHasProjectAccess({
    projectId: props.projectId,
    scope: "dashboards:CUD",
  });
  const definition = widget.definition;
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
    authoring &&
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
  const copy = async () => {
    try {
      await copyTextToClipboard(
        JSON.stringify(buildWidgetExport(exportSource), null, 2),
      );
      capture("dashboard:widget_copied_to_clipboard", {
        surface: "grid_menu",
        kind: "widget",
        widget_id: widget.id,
        dashboard_id: props.dashboardId,
      });
      showSuccessToast({
        operation: "widget.copy",
        title: "Widget copied",
        description: "Paste it on any dashboard with Cmd/Ctrl+V.",
      });
    } catch {
      showErrorToast("Copy failed", "Could not write to the clipboard.", {
        operation: "widget.copy",
        errorOrigin: "frontend",
        errorCategory: "permission",
      });
    }
  };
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
      {
        id: "copy",
        type: "item",
        title: "Copy widget",
        icon: CopyIcon,
        onClick: copy,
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
          actions={actions}
        />
      ) : (
        <WidgetChartCard
          title={definition.config.title}
          description={definition.config.description}
          content={{ type: "loading", progress: { type: "spinner" } }}
          actions={actions}
        />
      )}
    </div>
  );
}
