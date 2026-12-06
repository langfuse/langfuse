/* eslint-disable @typescript-eslint/no-use-before-define */
import { useCanAuthorDashboardWidgets } from "@/src/features/feature-flags/hooks/useCanAuthorDashboardWidgets";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { SavedWidgetEditor } from "./components/SavedWidgetEditor";
import { useRouter } from "next/router";
import Page from "@/src/components/layouts/Page";
import { api } from "@/src/utils/api";
import { ConnectedWidgetForm } from "@/src/features/widgets/components/ConnectedWidgetForm";
import { type WidgetSavePayload } from "@/src/features/widgets/components/widgetFormSchema";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { type metricAggregations, type views } from "@langfuse/shared/query";
import { type z } from "zod";
import { SelectDashboardDialog } from "@/src/features/dashboard/components/SelectDashboardDialog";
import { useState } from "react";
import { useReadPath } from "@/src/features/events/hooks/useReadPath";
import { getDefaultView } from "@/src/features/widgets/utils";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import {
  asSingleQueryParam,
  useReadyRouteParams,
} from "@/src/hooks/useReadyRouteParams";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";

export default function NewWidgetPage() {
  const route = useReadyRouteParams(["projectId"]);
  const router = useRouter();
  const authoringEnabled = useCanAuthorDashboardWidgets(
    route.ready ? route.params.projectId : undefined,
  );
  const canEdit = useHasProjectAccess({
    projectId: route.ready ? route.params.projectId : undefined,
    scope: "dashboards:CUD",
  });
  if (!route.ready) return <RouteParamsPendingFallback />;
  if (authoringEnabled && canEdit)
    return (
      <SavedWidgetEditor
        projectId={route.params.projectId}
        dashboardId={asSingleQueryParam(router.query.dashboardId)}
      />
    );
  return <NewWidgetView projectId={route.params.projectId} />;
}

function NewWidgetView({ projectId }: { projectId: string }) {
  const router = useRouter();
  const dashboardId = asSingleQueryParam(router.query.dashboardId);
  const { isV4, isResolved } = useReadPath();
  const capture = usePostHogClientCapture();

  const dashboards = api.dashboard.allDashboards.useQuery(
    {
      projectId,
      page: 1,
      limit: 500,
      orderBy: { column: "updatedAt", order: "DESC" },
    },
    { enabled: Boolean(projectId) },
  );

  const createWidgetMutation = api.dashboardWidgets.create.useMutation({
    onSuccess: async (data, variables) => {
      // Which measure/aggregation/chart shapes do users actually save?
      capture("dashboard:widget_saved", {
        isNew: true,
        view: variables.view,
        chartType: variables.chartType,
        measures: variables.metrics.map((m) => `${m.agg}:${m.measure}`),
        dimensionCount: variables.dimensions.length,
        filterCount: variables.filters.length,
      });
      showSuccessToast({
        operation: "widget.create",
        title: "Widget created successfully",
        description: "Your widget has been created.",
      });

      if (dashboardId) {
        await router.push(
          `/project/${projectId}/dashboards/${dashboardId}?addWidgetId=${data.widget.id}`,
        );
        return;
      }

      const dashboardData =
        dashboards.data ?? (await dashboards.refetch()).data;

      if (
        dashboardData &&
        !dashboardData.dashboards.some(
          (dashboard) => dashboard.owner === "PROJECT",
        )
      ) {
        await router.push(`/project/${projectId}/widgets`);
      } else {
        setPendingWidgetId(data.widget.id); // store for dialog
        setDashboardDialogOpen(true);
      }
    },
    onError: (error) => {
      showErrorToast(
        "Failed to save widget",
        error.message,
        classifyTrpcToastError(error, "widget.create"),
      );
    },
  });

  const handleSaveWidget = (widgetData: WidgetSavePayload) => {
    if (!widgetData.name.trim()) {
      showErrorToast("Error", "Widget name is required", {
        operation: "widget.create",
        errorOrigin: "frontend",
        errorCategory: "user_input",
      });
      return;
    }

    // Prepare the widget data
    createWidgetMutation.mutate({
      projectId,
      name: widgetData.name,
      description: widgetData.description,
      view: widgetData.view as z.infer<typeof views>,
      dimensions: widgetData.dimensions,
      metrics: widgetData.metrics.map((metric) => ({
        measure: metric.measure,
        agg: metric.agg as z.infer<typeof metricAggregations>,
      })),
      filters: widgetData.filters,
      chartType: widgetData.chartType,
      chartConfig: widgetData.chartConfig,
    });
  };

  const [dashboardDialogOpen, setDashboardDialogOpen] = useState(false);
  const [pendingWidgetId, setPendingWidgetId] = useState<string | null>(null);

  // The form seeds its default view from the read path once, at mount — an
  // unresolved session would permanently seed the v3 default for a v4 user.
  if (!isResolved) {
    return (
      <Page
        withPadding
        headerProps={{
          title: "New Widget",
          help: {
            description: "Create a new widget",
          },
        }}
      >
        <div className="flex h-3/4 min-h-36 w-full items-center justify-center rounded-md">
          <div className="bg-skeleton h-full w-full rounded-md" />
        </div>
      </Page>
    );
  }

  return (
    <Page
      withPadding
      headerProps={{
        title: "New Widget",
        help: {
          description: "Create a new widget",
        },
      }}
    >
      <ConnectedWidgetForm
        // No `key` on the beta flag: WidgetForm derives viewVersion (and its
        // available views/measures/filter columns) reactively from isV4
        // + the selected view, so a live beta toggle re-derives them without a
        // remount — preserving the in-progress form. The only tradeoff is that
        // an untouched form's default view no longer auto-switches on toggle;
        // the initial mount still seeds the beta-aware default view below.
        projectId={projectId}
        onSave={handleSaveWidget}
        initialValues={{
          name: "",
          description: "",
          view: getDefaultView(isV4),
          dimension: "none",
          measure: "count",
          aggregation: "count",
          filters: [],
          chartType: "LINE_TIME_SERIES",
          chartConfig: { type: "LINE_TIME_SERIES" },
        }}
        widgetId={undefined}
      />
      {pendingWidgetId && (
        <SelectDashboardDialog
          open={dashboardDialogOpen}
          onOpenChange={setDashboardDialogOpen}
          projectId={projectId}
          onSelectDashboard={(dashboardId) => {
            router.push(
              `/project/${projectId}/dashboards/${dashboardId}?addWidgetId=${pendingWidgetId}`,
            );
          }}
          onSkip={() => {
            router.push(`/project/${projectId}/widgets`);
          }}
        />
      )}
    </Page>
  );
}
