import { useCanAuthorDashboardWidgets } from "@/src/features/feature-flags/hooks/useCanAuthorDashboardWidgets";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { INVALID_WIDGET_MESSAGE } from "./components/InvalidWidgetCard";
import { SavedWidgetEditor } from "./components/SavedWidgetEditor";
import { useRouter } from "next/router";
import Page from "@/src/components/layouts/Page";
import { ErrorPage } from "@/src/components/ErrorPage";
import { api } from "@/src/utils/api";
import { ConnectedWidgetForm } from "@/src/features/widgets/components/ConnectedWidgetForm";
import { type WidgetSavePayload } from "@/src/features/widgets/components/widgetFormSchema";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { type metricAggregations, type views } from "@langfuse/shared/query";
import { type z } from "zod";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";

export default function EditWidgetPage() {
  const router = useRouter();
  const { projectId, widgetId, dashboardId } = router.query as {
    projectId: string;
    widgetId: string;
    dashboardId?: string;
  };
  const authoringEnabled = useCanAuthorDashboardWidgets(projectId);
  const canEdit = useHasProjectAccess({ projectId, scope: "dashboards:CUD" });

  // Fetch the widget details
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  // The form derives its view/version declaration from the read path at
  // mount — an unresolved session would seed a v4 user's editor as v3.
  const { isResolved } = useReadPath();
  const {
    data: widgetData,
    isLoading: isWidgetLoading,
    isError: isWidgetError,
    isSuccess: isWidgetSuccess,
  } = api.dashboardWidgets.get.useQuery(
    {
      projectId,
      widgetId,
    },
    {
      enabled: Boolean(projectId) && Boolean(widgetId),
    },
  );

  // Update widget mutation
  const updateWidgetMutation = api.dashboardWidgets.update.useMutation({
    onSettled: () => {
      utils.dashboardWidgets.invalidate();
    },
    onSuccess: (data, variables) => {
      // Which measure/aggregation/chart shapes do users actually save?
      capture("dashboard:widget_saved", {
        isNew: false,
        view: variables.view,
        chartType: variables.chartType,
        measures: variables.metrics.map((m) => `${m.agg}:${m.measure}`),
        dimensionCount: variables.dimensions.length,
        filterCount: variables.filters.length,
      });
      showSuccessToast({
        operation: "widget.update",
        title: "Widget updated successfully",
        description: "Your widget has been updated.",
      });
      // Navigate back to dashboard if provided else widgets list
      if (dashboardId) {
        router.push(
          `/project/${projectId}/dashboards/${dashboardId}?addWidgetId=${widgetId}`,
        );
      } else {
        router.push(`/project/${projectId}/widgets`);
      }
    },
    onError: (error) => {
      showErrorToast(
        "Failed to update widget",
        error.message,
        classifyTrpcToastError(error, "widget.update"),
      );
    },
  });

  // Handle update widget
  const handleUpdateWidget = (widgetFormData: WidgetSavePayload) => {
    if (!widgetId) return;

    updateWidgetMutation.mutate({
      projectId,
      widgetId,
      name: widgetFormData.name,
      description: widgetFormData.description,
      view: widgetFormData.view as z.infer<typeof views>,
      dimensions: widgetFormData.dimensions,
      metrics: widgetFormData.metrics.map((metric) => ({
        measure: metric.measure,
        agg: metric.agg as z.infer<typeof metricAggregations>,
      })),
      filters: widgetFormData.filters,
      chartType: widgetFormData.chartType,
      chartConfig: widgetFormData.chartConfig,
    });
  };

  if (isWidgetError || (isWidgetSuccess && !widgetData))
    return (
      <Page withPadding headerProps={{ title: "Edit widget" }}>
        <ErrorPage
          title="Widget unavailable"
          message="This widget could not be loaded. It may have been removed, use an unsupported format, or be unavailable to your account."
          additionalButton={{
            label: "Back to widgets",
            href: `/project/${projectId}/widgets`,
          }}
        />
      </Page>
    );

  if (widgetData?.invalid)
    return (
      <Page withPadding headerProps={{ title: widgetData.name }}>
        <ErrorPage
          title="Invalid widget configuration"
          message={INVALID_WIDGET_MESSAGE}
          additionalButton={{
            label: "Back to widgets",
            href: `/project/${projectId}/widgets`,
          }}
        />
      </Page>
    );

  if (
    widgetData &&
    isResolved &&
    ((authoringEnabled && canEdit) || widgetData.definition)
  )
    return (
      <SavedWidgetEditor
        projectId={projectId}
        dashboardId={dashboardId}
        widget={widgetData}
      />
    );

  return (
    <Page
      withPadding
      headerProps={{
        title: "Edit widget",
        help: {
          description: "Edit an existing widget",
        },
      }}
    >
      {!isWidgetLoading && widgetData && isResolved ? (
        <ConnectedWidgetForm
          // Remount when the edited widget changes so its loaded values seed
          // the form defaults once, rather than syncing via an effect.
          key={widgetId}
          projectId={projectId}
          widgetId={widgetId}
          onSave={handleUpdateWidget}
          initialValues={{
            name: widgetData.name,
            description: widgetData.description,
            view: widgetData.view as z.infer<typeof views>,
            // Pass complete arrays for editing mode
            metrics: widgetData.metrics,
            dimensions: widgetData.dimensions,
            // Keep single values for backward compatibility and fallbacks
            dimension: widgetData.dimensions.slice().shift()?.field ?? "none",
            measure: widgetData.metrics.slice().shift()?.measure ?? "count",
            aggregation:
              (widgetData.metrics.slice().shift()?.agg as z.infer<
                typeof metricAggregations
              >) ?? "count",
            filters: widgetData.filters,
            chartType: widgetData.chartType,
            chartConfig: widgetData.chartConfig,
            minVersion: widgetData.minVersion,
          }}
        />
      ) : (
        <div className="flex h-[300px] items-center justify-center">
          <p className="text-muted-foreground">Loading...</p>
        </div>
      )}
    </Page>
  );
}
