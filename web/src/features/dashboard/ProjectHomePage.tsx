import { AgentFilter } from "@/src/features/agents/components/AgentFilter";
import { useAgentFilterSelection } from "@/src/features/agents/hooks/useAgentFilterSelection";
import { FilterInput } from "@/src/components/design-system/fields/FilterInput/FilterInput";
import { isEqual } from "lodash";
/* eslint-disable react/no-unstable-nested-components */
import { useRouter } from "next/router";
import {
  api,
  reportTrpcErrorWithoutToast,
  shouldRetryResourceQuery,
} from "@/src/utils/api";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import {
  formatDashboardActionError,
  isTrpcNotFoundError,
} from "@/src/features/dashboard/lib/formatDashboardError";
import { TimeRangePicker } from "@/src/components/date-picker";
import { DataHistoryNote } from "@/src/features/plan-locks/components/DataHistoryNote/DataHistoryNote";
import { PageHeaderControlsPortal } from "@/src/components/layouts/page-header-controls-slot";
import { useDashboardFilterOptions } from "@/src/hooks/useDashboardFilterOptions";
import { useQueryFilterState } from "@/src/features/filters/hooks/useFilterState";
import { useFilterBuilderAnalytics } from "@/src/features/filters/hooks/useFilterBuilderAnalytics";
import { EnvironmentSelect } from "@/src/features/dashboard/EnvironmentSelect";

import {
  LANGFUSE_HOME_DASHBOARD_DEFINITION,
  LANGFUSE_HOME_DASHBOARD_ID,
  type FilterState,
} from "@langfuse/shared";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { StringParam, useQueryParam } from "use-query-params";
import {
  DASHBOARD_AGGREGATION_OPTIONS,
  rangeToString,
  toAbsoluteTimeRange,
} from "@/src/utils/date-range-utils";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import { useDebounce } from "@/src/hooks/useDebounce";
import { useEntitlementLimit } from "@/src/features/entitlements/hooks";
import {
  usePresetLockedOn,
  usePresetsFooterLock,
  useDataHistoryLock,
} from "@/src/features/plan-locks/hooks";
import { PresetLockFooter } from "@/src/features/plan-locks/components/PresetLockFooter/PresetLockFooter";
import Page from "@/src/components/layouts/Page";

import { useEnvironmentFilter } from "@/src/hooks/useEnvironmentFilter";
import { convertSelectedEnvironmentsToFilter } from "@/src/utils/environmentFilter";
import {
  useReadPath,
  type ResolvedReadPath,
} from "@/src/features/events/hooks/useReadPath";

import { type ViewVersion } from "@langfuse/shared/query";
import { useEnvironmentFilterOptionsCache } from "@/src/hooks/use-environment-filter-options-cache";
import {
  DashboardQuerySchedulerProvider,
  getDashboardQuerySchedulerMaxConcurrent,
  useDashboardQueryScheduler,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import Link from "next/link";
import { LockIcon, PencilIcon } from "@langfuse/icons";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { Button } from "@/src/components/ui/button";
import { DashboardBlocksProvider } from "@/src/features/dashboard-blocks/DashboardBlocksProvider";
import { DashboardWidgetsGrid } from "@/src/features/dashboard-blocks/DashboardWidgetsGrid";
import { ConnectedHomeDashboardSelect } from "@/src/features/dashboard/components/ConnectedHomeDashboardSelect";
import { HaloHome } from "@/src/features/dashboard/components/HaloHome";
import { useTracingCheck } from "@/src/features/dashboard/hooks/useTracingCheck";
import { useIsInAppAgentLauncherVisible } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";
import {
  useOrgAiFeaturesEnabled,
  useQueryProjectOrOrganization,
} from "@/src/features/projects/hooks";

const WIDGET_FILTER_DEBOUNCE_MS = 600;

function HomePending() {
  return (
    <Page withPadding scrollable headerProps={{ title: "Home" }}>
      <div className="flex h-3/4 min-h-36 w-full items-center justify-center rounded-md">
        <div className="bg-skeleton h-full w-full rounded-md" />
      </div>
    </Page>
  );
}

function HomeDashboardBody({
  isLoading,
  isPeekNotFound,
  isError,
  isRetrying,
  isPeek,
  onClearPeek,
  onRetry,
  dashboardName,
  gridProps,
}: {
  isLoading: boolean;
  isPeekNotFound: boolean;
  isError: boolean;
  isRetrying: boolean;
  isPeek: boolean;
  onClearPeek: () => void;
  onRetry: () => void;
  dashboardName: string;
  gridProps: ComponentProps<typeof DashboardWidgetsGrid>["gridProps"];
}) {
  if (isLoading) {
    return (
      <div className="flex h-3/4 min-h-36 w-full items-center justify-center rounded-md">
        <div className="bg-skeleton h-full w-full rounded-md" />
      </div>
    );
  }
  if (isPeekNotFound) {
    return (
      <div className="flex h-64 flex-col items-center justify-center gap-3">
        <InlineErrorState
          message="Dashboard not found"
          description="This dashboard doesn't exist or was deleted."
        />
        <Button variant="outline" size="sm" onClick={onClearPeek}>
          Show default home
        </Button>
      </div>
    );
  }
  if (isError) {
    return (
      <div className="flex h-64 items-center justify-center">
        <InlineErrorState
          message={
            isPeek
              ? "Couldn't load this dashboard"
              : "Couldn't load your home dashboard"
          }
          onRetry={onRetry}
          isRetrying={isRetrying}
        />
      </div>
    );
  }
  return (
    <DashboardWidgetsGrid dashboardName={dashboardName} gridProps={gridProps} />
  );
}

// Controller: no widget query may fire before the session resolves the v3/v4
// read path — an unresolved session used to read as v3, fire a full wave of
// legacy-table queries, then re-run the whole dashboard on v4 once the
// session landed (via the scheduler reset key below). The Home with the Ask
// box reads nothing by version, so it does not wait for the read path. It
// does wait for org AI Features: the box stays unmounted until that is on.
export default function ProjectHomePage() {
  const { readPath } = useReadPath();
  const aiFeaturesEnabled = useOrgAiFeaturesEnabled();
  const hasHalo = useIsInAppAgentLauncherVisible();
  if (aiFeaturesEnabled === undefined) {
    return <HomePending />;
  }
  if (hasHalo && aiFeaturesEnabled) {
    return <HaloHome />;
  }
  if (readPath === "unknown") {
    return <HomePending />;
  }
  return <HomeDashboard readPath={readPath} />;
}

function HomeDashboard({ readPath }: { readPath: ResolvedReadPath }) {
  const router = useRouter();
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const onFilterAnalyticsEvent = useFilterBuilderAnalytics(
    "home-dashboard",
    false,
  );
  const projectId = router.query.projectId as string;
  const { agentName, agentScope, setAgentName, setRequireRun } =
    useAgentFilterSelection(projectId);
  const { project } = useQueryProjectOrOrganization();
  const { hasTracingConfigured, isTracingCheckLoading } =
    useTracingCheck(projectId);
  const { timeRange, setTimeRange } = useDashboardDateRange();
  const isV4 = readPath === "v4";
  const metricsVersion: ViewVersion = isV4 ? "v2" : "v1";

  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange) ?? undefined,
    [timeRange],
  );
  const dataHistoryLock = useDataHistoryLock(absoluteTimeRange?.from);

  const lookbackLimit = useEntitlementLimit("data-access-days");
  const presetLockedOn = usePresetLockedOn();
  const presetsFooterLock = usePresetsFooterLock();

  const [userFilterState, setUserFilterState] = useQueryFilterState(
    [],
    "dashboard",
    projectId,
  );
  const [widgetFilters, setWidgetFilters] = useState(userFilterState);
  useEffect(() => {
    const timeout = setTimeout(
      () =>
        setWidgetFilters((current) =>
          isEqual(current, userFilterState) ? current : userFilterState,
        ),
      WIDGET_FILTER_DEBOUNCE_MS,
    );
    return () => clearTimeout(timeout);
  }, [userFilterState]);

  const { nameOptions, tagsOptions } = useDashboardFilterOptions({
    projectId,
    isV4,
    timeRange,
  });

  const environmentOptionsState = useEnvironmentFilterOptionsCache({
    projectId,
    timeRange,
  });
  const environmentOptions: string[] =
    environmentOptionsState.environmentOptions;

  const { selectedEnvironments, setSelectedEnvironments } =
    useEnvironmentFilter(environmentOptions, projectId);
  const setSelectedEnvironmentsDebounced = useDebounce(setSelectedEnvironments);

  const filterColumns: ComponentProps<typeof FilterInput>["columns"] = [
    {
      name: "Trace Name",
      id: "traceName",
      type: "stringOptions",
      options: nameOptions,
      internal: "internalValue",
    },
    {
      name: "Tags",
      id: "tags",
      type: "arrayOptions",
      options: tagsOptions,
      internal: "internalValue",
    },
    {
      name: "User",
      id: "user",
      type: "string",
      internal: "internalValue",
    },
    {
      name: "Release",
      id: "release",
      type: "string",
      internal: "internalValue",
    },
    {
      name: "Version",
      id: "version",
      type: "string",
      internal: "internalValue",
    },
  ];

  const dashboardTimeRangePresets = DASHBOARD_AGGREGATION_OPTIONS;

  const environmentFilter = useMemo(
    () =>
      convertSelectedEnvironmentsToFilter(
        ["environment"],
        selectedEnvironments,
      ),
    [selectedEnvironments],
  );

  const isDashboardDataReady = environmentOptionsState.isReady;

  // Home renders the project's selected dashboard (Project.homeDashboardId);
  // unset/missing pointers resolve server-side to the Langfuse-curated
  // default. Fall back to the shared constant so Home still renders when the
  // curated row does not exist yet (e.g. worker has not run against this DB).
  const homeDashboard = api.dashboard.getHomeDashboard.useQuery(
    { projectId },
    {
      enabled: Boolean(projectId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );
  const appliedDefaultId =
    homeDashboard.data?.homeDashboardId ?? LANGFUSE_HOME_DASHBOARD_ID;

  // Selecting in the picker "peeks" a dashboard on Home — tracked in the URL
  // (?dashboard=...) so the state is explicit and linkable; the bare URL
  // always shows the project default. "Set default" persists for the project.
  const [peekParam, setPeekParam] = useQueryParam("dashboard", StringParam);
  const peekId = peekParam && peekParam !== appliedDefaultId ? peekParam : null;
  const setPeekId = useCallback(
    (id: string | null) => {
      // replaceIn: peeking is view state, not a navigation history entry
      setPeekParam(id ?? undefined, "replaceIn");
    },
    [setPeekParam],
  );
  const peekQuery = api.dashboard.getDashboard.useQuery(
    { projectId, dashboardId: peekId ?? "" },
    {
      enabled: Boolean(projectId) && Boolean(peekId),
      retry: shouldRetryResourceQuery,
      meta: { silentAllErrors: true },
    },
  );

  const displayedDashboard = peekId
    ? (peekQuery.data ?? null)
    : (homeDashboard.data?.dashboard ?? null);
  const dashboardId =
    displayedDashboard?.id ?? peekId ?? LANGFUSE_HOME_DASHBOARD_ID;
  const dashboardName = displayedDashboard?.name ?? "Langfuse Home";
  const dashboardOwner = displayedDashboard?.owner ?? "LANGFUSE";
  // Show a loading state until the home resolution (or peek fetch) settles —
  // rendering the curated fallback early would flash the wrong layout and
  // fire its widget queries whenever the project default is a different
  // dashboard. The constant fallback only renders once the query has settled
  // without a dashboard (curated row missing / no read access).
  const activeDashboardQuery = peekId ? peekQuery : homeDashboard;
  const isResolvingDashboard = activeDashboardQuery.isPending;
  const isPeekNotFound =
    Boolean(peekId) &&
    peekQuery.isError &&
    !peekQuery.data &&
    isTrpcNotFoundError(peekQuery.error);

  const hasRbacCUDAccess = useHasProjectAccess({
    projectId,
    scope: "dashboards:CUD",
  });
  const hasSetupTracingAccess = useHasProjectAccess({
    projectId: project?.id,
    scope: "apiKeys:CUD",
  });

  const [setHomeError, setSetHomeError] = useState<string | null>(null);

  // Silent on success: the "Set default" button disappearing is the feedback.
  const setHomeDashboard = api.dashboard.setHomeDashboard.useMutation({
    onSuccess: () => {
      setSetHomeError(null);
      utils.dashboard.getHomeDashboard.invalidate();
      setPeekId(null);
    },
    onError: (e) => {
      reportTrpcErrorWithoutToast(e, "dashboards");
      setSetHomeError(
        formatDashboardActionError(
          e,
          "Couldn't set the default home dashboard. Please try again.",
        ),
      );
    },
  });

  // Usage analytics: which dashboard Home actually shows (default vs peek)
  const viewedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!displayedDashboard || viewedRef.current === displayedDashboard.id)
      return;
    viewedRef.current = displayedDashboard.id;
    capture("dashboard:home_dashboard_viewed", {
      dashboard_id: displayedDashboard.id,
      dashboard_owner: displayedDashboard.owner,
      is_peek: Boolean(peekId),
      is_curated_default: !peekId && !homeDashboard.data?.homeDashboardId,
    });
  }, [
    displayedDashboard,
    peekId,
    homeDashboard.data?.homeDashboardId,
    capture,
  ]);

  const definition =
    displayedDashboard?.definition ?? LANGFUSE_HOME_DASHBOARD_DEFINITION;

  // The dashboard's saved filters apply as the base (like the detail page),
  // with Home's own user/environment filters on top.
  const gridFilterState: FilterState = useMemo(
    () => [
      ...(displayedDashboard?.filters ?? []),
      ...widgetFilters,
      ...environmentFilter,
    ],
    [displayedDashboard?.filters, widgetFilters, environmentFilter],
  );

  const getWidgetSchedulerId = useCallback(
    (widgetPlacementId: string) =>
      `${projectId}:${dashboardId}:${widgetPlacementId}`,
    [projectId, dashboardId],
  );

  const schedulerResetKey = useMemo(() => {
    return [
      projectId,
      dashboardId,
      metricsVersion,
      absoluteTimeRange?.from?.toISOString() ?? "",
      absoluteTimeRange?.to?.toISOString() ?? "",
      JSON.stringify(widgetFilters),
      selectedEnvironments.join(","),
    ].join("|");
  }, [
    absoluteTimeRange?.from,
    absoluteTimeRange?.to,
    dashboardId,
    metricsVersion,
    projectId,
    selectedEnvironments,
    widgetFilters,
  ]);

  const schedulerStore = useDashboardQueryScheduler({
    maxConcurrent: getDashboardQuerySchedulerMaxConcurrent(timeRange),
    resetKey: schedulerResetKey,
  });

  const handleDashboardChange = (id: string) => {
    setSetHomeError(null);
    capture("dashboard:home_dashboard_peeked", {
      dashboard_id: id,
      is_default: id === appliedDefaultId,
    });
    setPeekId(id === appliedDefaultId ? null : id);
  };

  const handleSetDefaultDashboard = () => {
    setSetHomeError(null);
    capture("dashboard:home_dashboard_set_default", {
      dashboard_id: dashboardId,
      source: "home_selector",
    });
    setHomeDashboard.mutate({
      projectId,
      dashboardId:
        dashboardId === LANGFUSE_HOME_DASHBOARD_ID ? null : dashboardId,
    });
  };

  const handleEditDashboard = () => {
    capture("dashboard:home_edit_pencil_click", {
      dashboard_id: dashboardId,
      dashboard_owner: dashboardOwner,
    });
  };

  const hasDashboardError =
    activeDashboardQuery.isError && !activeDashboardQuery.data;
  const dashboardState: ComponentProps<
    typeof DashboardBlocksProvider
  >["dashboardState"] = (() => {
    if (isResolvingDashboard) return { status: "loading" };
    if (hasDashboardError) {
      return {
        status: "error",
        retry: () => activeDashboardQuery.refetch(),
      };
    }
    return { status: "ready" };
  })();

  return (
    <DashboardQuerySchedulerProvider
      store={schedulerStore}
      agentScope={agentScope}
      keepsToPlanHistory
      shouldBucketQueriesByTimeRange={!("from" in timeRange)}
    >
      <Page
        withPadding
        scrollable
        headerProps={{
          title: "Home",
          actionButtonsLeft: (
            <>
              <EnvironmentSelect
                value={selectedEnvironments}
                onValueChange={setSelectedEnvironmentsDebounced}
                options={environmentOptions}
              />
              <FilterInput
                value={userFilterState}
                onChange={setUserFilterState}
                onAnalyticsEvent={onFilterAnalyticsEvent}
                columns={filterColumns}
              />
            </>
          ),
          actionButtonsRight: (
            <>
              <ConnectedHomeDashboardSelect
                projectId={projectId}
                value={dashboardId}
                defaultDashboardId={appliedDefaultId}
                onValueChange={handleDashboardChange}
                currentDashboardName={dashboardName}
              />
              {Boolean(peekId) && !isPeekNotFound && hasRbacCUDAccess && (
                <Button
                  variant="outline"
                  loading={setHomeDashboard.isPending}
                  title="Show this dashboard on Home for everyone in this project"
                  onClick={handleSetDefaultDashboard}
                >
                  Set default
                </Button>
              )}
              <Button
                variant="outline"
                size="icon"
                title="Edit this dashboard in Dashboards"
                asChild
              >
                <Link
                  href={`/project/${projectId}/dashboards/${encodeURIComponent(dashboardId)}`}
                  onClick={handleEditDashboard}
                >
                  <PencilIcon size="base" color="default" />
                  <span className="sr-only">
                    Edit this dashboard in Dashboards
                  </span>
                </Link>
              </Button>
              {!isTracingCheckLoading &&
                !hasTracingConfigured &&
                project &&
                (hasSetupTracingAccess ? (
                  <Link href={`/project/${project.id}/traces`}>
                    <Button>Configure Tracing</Button>
                  </Link>
                ) : (
                  <Button disabled>
                    <LockIcon
                      size="base"
                      color="default"
                      __rawClassName="mr-2 -ml-0.5"
                      aria-hidden="true"
                    />
                    Configure Tracing
                  </Button>
                ))}
            </>
          ),
          actionButtonsMenu: ({ closeMenu }) => (
            <>
              <div className="flex flex-col gap-1">
                <span className="text-muted-foreground px-2 text-xs">
                  Dashboard
                </span>
                <div className="[&_[role=combobox]]:w-full [&_[role=combobox]]:max-w-none">
                  <ConnectedHomeDashboardSelect
                    projectId={projectId}
                    value={dashboardId}
                    defaultDashboardId={appliedDefaultId}
                    onValueChange={handleDashboardChange}
                    currentDashboardName={dashboardName}
                  />
                </div>
                {Boolean(peekId) && !isPeekNotFound && hasRbacCUDAccess && (
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={setHomeDashboard.isPending}
                    onClick={handleSetDefaultDashboard}
                    className="w-full justify-start font-normal"
                  >
                    Set as project default
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  asChild
                  className="w-full justify-start gap-2 font-normal"
                >
                  <Link
                    href={`/project/${projectId}/dashboards/${encodeURIComponent(dashboardId)}`}
                    onClick={() => {
                      handleEditDashboard();
                      closeMenu();
                    }}
                  >
                    <PencilIcon size="base" color="default" />
                    Edit dashboard
                  </Link>
                </Button>
                {!isTracingCheckLoading &&
                  !hasTracingConfigured &&
                  project &&
                  (hasSetupTracingAccess ? (
                    <Button
                      asChild
                      size="sm"
                      className="w-full justify-start font-normal"
                    >
                      <Link
                        href={`/project/${project.id}/traces`}
                        onClick={() => closeMenu()}
                      >
                        Configure tracing
                      </Link>
                    </Button>
                  ) : (
                    <Button
                      disabled
                      size="sm"
                      className="w-full justify-start gap-2 font-normal"
                    >
                      <LockIcon size="base" aria-hidden="true" />
                      Configure tracing
                    </Button>
                  ))}
              </div>
              <div className="grid grid-cols-2 gap-2 border-t pt-2">
                <span className="text-muted-foreground col-span-2 px-2 text-xs">
                  Data
                </span>
                <EnvironmentSelect
                  label="Environment"
                  value={selectedEnvironments}
                  onValueChange={setSelectedEnvironmentsDebounced}
                  options={environmentOptions}
                />
                <FilterInput
                  value={userFilterState}
                  onChange={setUserFilterState}
                  onAnalyticsEvent={onFilterAnalyticsEvent}
                  columns={filterColumns}
                />
              </div>
            </>
          ),
        }}
      >
        <PageHeaderControlsPortal>
          {absoluteTimeRange && (
            <AgentFilter
              projectId={projectId}
              dateRange={absoluteTimeRange}
              rangeToken={rangeToString(timeRange)}

              value={agentName}
              onValueChange={setAgentName}
              requireRun={agentScope?.requireRun === true}
              onRequireRunChange={setRequireRun}
            />
          )}
          <TimeRangePicker
            presetLockedOn={presetLockedOn}
            presetsFooter={
              presetsFooterLock && <PresetLockFooter {...presetsFooterLock} />
            }
            timeRange={timeRange}
            onTimeRangeChange={setTimeRange}
            timeRangePresets={dashboardTimeRangePresets}
            className="my-0 max-w-full overflow-x-auto"
            triggerClassName="px-2"
            disabled={
              lookbackLimit
                ? {
                    before: new Date(
                      new Date().getTime() -
                        lookbackLimit * 24 * 60 * 60 * 1000,
                    ),
                  }
                : undefined
            }
          />
        </PageHeaderControlsPortal>
        {dataHistoryLock && <DataHistoryNote {...dataHistoryLock} />}
        {setHomeError ? (
          <div className="mb-3">
            <Banner variant="error" onDismiss={() => setSetHomeError(null)}>
              {setHomeError}
            </Banner>
          </div>
        ) : null}
        <DashboardBlocksProvider
          key={`${projectId}:${dashboardId}`}
          projectId={projectId}
          dashboardId={dashboardId}
          canEdit={dashboardOwner === "PROJECT" && hasRbacCUDAccess}
          canCloneToEdit={dashboardOwner === "LANGFUSE" && hasRbacCUDAccess}
          readPath={readPath}
          dateRange={absoluteTimeRange}
          filterState={gridFilterState}
          widgets={definition.widgets}
          dashboardState={dashboardState}
        >
          <HomeDashboardBody
            isLoading={!isDashboardDataReady || isResolvingDashboard}
            isPeekNotFound={isPeekNotFound}
            isError={hasDashboardError}
            isRetrying={activeDashboardQuery.isFetching}
            isPeek={Boolean(peekId)}
            onClearPeek={() => setPeekId(null)}
            onRetry={() => {
              activeDashboardQuery.refetch();
            }}
            dashboardName={dashboardName}
            gridProps={{
              widgets: definition.widgets,
              onChange: () => undefined,
              canEdit: false,
              dashboardId,
              projectId,
              readPath,
              dateRange: absoluteTimeRange,
              filterState: gridFilterState,
              onDeleteWidget: () => undefined,
              dashboardOwner,
              getWidgetSchedulerId,
              readOnly: true,
            }}
          />
        </DashboardBlocksProvider>
      </Page>
    </DashboardQuerySchedulerProvider>
  );
}
