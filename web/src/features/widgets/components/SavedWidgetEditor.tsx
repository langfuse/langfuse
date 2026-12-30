import { type EditableWidgetDefinition } from "@langfuse/shared/dashboards";
import { DashboardWidget } from "./DashboardWidget";
import Page from "@/src/components/layouts/Page";
import { MultiQueryChart } from "@/src/features/dashboard-blocks/multi-query/MultiQueryChart";
import { DashboardMarkdown } from "@/src/features/dashboard-blocks/DashboardMarkdown";
import {
  rangeFromString,
  toAbsoluteTimeRange,
  DASHBOARD_AGGREGATION_OPTIONS,
} from "@/src/utils/date-range-utils";
import { useRouter } from "next/router";
import { useMemo, useRef, useState } from "react";
import { DashboardBlockEditor } from "@/src/features/dashboard-blocks/DashboardBlockEditor";
import {
  HOME_DASHBOARD_PRESET_IDS,
  type HomeDashboardPresetId,
} from "@langfuse/shared";
import { resolveSavedWidgetEditorDefinition } from "@/src/features/widgets/utils/widget-definition";
import { api, type RouterOutputs } from "@/src/utils/api";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { MultiQueryEditor } from "@/src/features/dashboard-blocks/multi-query/MultiQueryEditor";
import { DashboardMarkdownEditor } from "@/src/features/dashboard-blocks/DashboardMarkdownEditor";
import { useDashboardBlockCapabilities } from "@/src/features/dashboard-blocks/useDashboardBlockCapabilities";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";

type Widget = Exclude<
  NonNullable<RouterOutputs["dashboardWidgets"]["get"]>,
  { invalid: true }
>;

export function SavedWidgetEditor({
  projectId,
  dashboardId,
  widget,
}: {
  projectId: string;
  dashboardId?: string;
  widget?: Widget;
}) {
  const router = useRouter();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const { readPath, isResolved } = useReadPath();
  const capabilities = useDashboardBlockCapabilities(projectId, true);
  const [isOpen, setIsOpen] = useState(true);
  const [fallbackRange] = useState(() => ({
    from: new Date(Date.now() - 30 * 86400000),
    to: new Date(),
  }));
  const dateRange = useMemo(() => {
    const value = router.query.dateRange;
    return typeof value === "string"
      ? (toAbsoluteTimeRange(
          rangeFromString(value, DASHBOARD_AGGREGATION_OPTIONS, "last30Days"),
        ) ?? fallbackRange)
      : fallbackRange;
  }, [router.query.dateRange, fallbackRange]);
  const adapted = widget
    ? resolveSavedWidgetEditorDefinition(widget)
    : { definition: undefined, error: undefined, readOnlyClassic: false };
  const definition =
    adapted.definition ??
    (!widget && router.query.kind === "markdown"
      ? {
          schemaVersion: 1 as const,
          kind: "markdown" as const,
          config: { title: "", content: "" },
        }
      : undefined);
  const back = () => {
    setIsOpen(false);
    return router.push(
      dashboardId
        ? `/project/${projectId}/dashboards/${dashboardId}`
        : `/project/${projectId}/widgets`,
    );
  };
  const editingOwnedWidget = widget?.owner === "PROJECT";
  const savedDefinition = useRef<EditableWidgetDefinition | undefined>(
    undefined,
  );
  const mutation = api.dashboardWidgets.saveDefinition.useMutation({
    onSuccess: async () => {
      const saved = savedDefinition.current;
      capture("dashboard:widget_saved", {
        isNew: !editingOwnedWidget,
        format: "versioned",
        hasThresholds: Boolean(
          saved?.kind === "multiQuery" &&
          saved.config.display.chartType === "NUMBER" &&
          saved.config.display.thresholds?.length,
        ),
      });
      await Promise.all([
        utils.dashboardWidgets.invalidate(),
        utils.dashboard.invalidate(),
      ]);
      await back();
    },
  });
  const save = (next: EditableWidgetDefinition) => {
    savedDefinition.current = next;
    mutation.mutate({
      projectId,
      widgetId: editingOwnedWidget ? widget.id : undefined,
      expectedRevision: editingOwnedWidget ? widget.revision : undefined,
      dashboardId: editingOwnedWidget ? undefined : dashboardId,
      definition: next,
    });
  };
  const error = mutation.error?.message;
  const dismiss = () => {
    if (!mutation.isPending) back();
  };
  if (
    widget &&
    adapted.readOnlyClassic &&
    router.isReady &&
    isResolved &&
    readPath !== "unknown"
  ) {
    return (
      <Page withPadding headerProps={{ title: widget.name }}>
        <p className="text-muted-foreground mb-4 text-sm">
          This classic widget uses a configuration the widget editor does not
          support. You can view and export it here. Its saved configuration has
          not changed.
        </p>
        <div className="h-[70vh] min-h-[400px]">
          <DashboardWidget
            projectId={projectId}
            dashboardId={dashboardId ?? ""}
            chartSync={undefined}
            readPath={readPath}
            placement={{
              id: widget.id,
              widgetId: widget.id,
              type: "widget",
              x: 0,
              y: 0,
              x_size: 12,
              y_size: 8,
            }}
            dateRange={dateRange}
            filterState={[]}
            dashboardOwner={widget.owner}
            onDeleteWidget={() => {}}
            readOnly
          />
        </div>
      </Page>
    );
  }
  if (
    widget &&
    definition &&
    router.isReady &&
    isResolved &&
    readPath !== "unknown" &&
    !capabilities.isPending &&
    !(capabilities.isError && !capabilities.data) &&
    !capabilities.data?.[definition.kind]
  ) {
    return (
      <Page
        withPadding
        headerProps={{ title: definition.config.title || widget.name }}
      >
        {definition.kind === "markdown" ? (
          <DashboardMarkdown
            title={definition.config.title}
            content={definition.config.content}
          />
        ) : (
          <div className="flex h-[70vh] min-h-[400px] flex-col">
            <p className="text-muted-foreground mb-3 text-sm">
              {dateRange.from.toLocaleString()} –{" "}
              {dateRange.to.toLocaleString()}
            </p>
            <MultiQueryChart
              config={definition.config}
              projectId={projectId}
              readPath={readPath}
              dateRange={dateRange}
              filterState={[]}
            />
          </div>
        )}
      </Page>
    );
  }
  const renderEditor = () => {
    if (
      !router.isReady ||
      !isResolved ||
      readPath === "unknown" ||
      capabilities.isPending
    )
      return (
        <Dialog title="Opening widget" noCapture>
          <Dialog.Body>Loading widget editor…</Dialog.Body>
        </Dialog>
      );
    if (adapted.error)
      return (
        <Dialog title="Cannot open widget" noCapture>
          <Dialog.Body>{adapted.error}</Dialog.Body>
        </Dialog>
      );
    if (capabilities.isError && !capabilities.data)
      return (
        <Dialog title="Couldn't load widget editor" noCapture>
          <Dialog.Body>
            <InlineErrorState
              message="Couldn't load widget permissions"
              onRetry={() => {
                capabilities.refetch();
              }}
              isRetrying={capabilities.isFetching}
            />
          </Dialog.Body>
        </Dialog>
      );
    if (!capabilities.data?.[definition?.kind ?? "multiQuery"])
      return (
        <Dialog title="Widget authoring unavailable" noCapture>
          <Dialog.Body>
            You do not have permission to edit widgets in this project.
          </Dialog.Body>
        </Dialog>
      );
    const template = router.query.template;
    if (
      !widget &&
      dashboardId &&
      typeof template === "string" &&
      HOME_DASHBOARD_PRESET_IDS.includes(template as HomeDashboardPresetId)
    )
      return (
        <DashboardBlockEditor
          placement={undefined}
          request={{
            kind: "multiQuery",
            preset: {
              source: {
                placementId: "",
                presetId: template as HomeDashboardPresetId,
              },
              selection: {},
              template: true,
            },
          }}
          projectId={projectId}
          dashboardId={dashboardId}
          canEdit
          readPath={readPath}
          dateRange={dateRange}
          filterState={[]}
          onSaved={() => {
            back();
          }}
          onCancel={dismiss}
        />
      );
    if (definition?.kind === "markdown")
      return (
        <DashboardMarkdownEditor
          initial={definition.config}
          pending={mutation.isPending}
          error={error}
          onSave={(config) =>
            save({ schemaVersion: 1, kind: "markdown", config })
          }
          onCancel={dismiss}
        />
      );
    return (
      <MultiQueryEditor
        initial={definition?.config}
        projectId={projectId}
        dateRange={router.query.dateRange ? dateRange : undefined}
        filterState={[]}
        readPath={readPath}
        savePending={mutation.isPending}
        saveError={error}
        onSave={(config) =>
          save({ schemaVersion: 1, kind: "multiQuery", config })
        }
        onCancel={dismiss}
      />
    );
  };
  return (
    <DialogPrimitive.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
    >
      {renderEditor()}
    </DialogPrimitive.Root>
  );
}
