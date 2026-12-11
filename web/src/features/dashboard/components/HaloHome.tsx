import { useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/router";
import { LANGFUSE_HOME_DASHBOARD_ID, type FilterState } from "@langfuse/shared";
import { type ViewVersion } from "@langfuse/shared/query";

import Page from "@/src/components/layouts/Page";
import { HomeAtAGlance } from "@/src/features/dashboard/components/HomeAtAGlance";
import { HomeTimeRangePicker } from "@/src/features/dashboard/components/HomeTimeRangePicker";
import {
  DashboardQuerySchedulerProvider,
  getDashboardQuerySchedulerMaxConcurrent,
  useDashboardQueryScheduler,
} from "@/src/features/dashboard/hooks/DashboardQuerySchedulerProvider";
import { useTracingCheck } from "@/src/features/dashboard/hooks/useTracingCheck";
import { type ResolvedReadPath } from "@/src/features/events/hooks/useReadPath";
import { InAppAgentHomeComposer } from "@/src/features/in-app-agent/components/InAppAgentHomeComposer";
import { InAppAgentInlineAskProvider } from "@/src/features/in-app-agent/components/InAppAgentInlineAskProvider";
import { DataHistoryNote } from "@/src/features/plan-locks/components/DataHistoryNote/DataHistoryNote";
import { useDataHistoryLock } from "@/src/features/plan-locks/hooks";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useEnvironmentFilterOptionsCache } from "@/src/hooks/use-environment-filter-options-cache";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import { api } from "@/src/utils/api";
import { toAbsoluteTimeRange } from "@/src/utils/date-range-utils";
import {
  convertSelectedEnvironmentsToFilter,
  isEnvironmentVisibleByDefault,
} from "@/src/utils/environmentFilter";

/**
 * Home for people who have Halo: the Ask box above "At a glance". The
 * dashboard itself lives on the dashboard page that section links to.
 */
export function HaloHome({ readPath }: { readPath: ResolvedReadPath }) {
  const router = useRouter();
  const projectId = router.query.projectId as string;

  const capture = usePostHogClientCapture();
  const { organization } = useQueryProjectOrOrganization();
  const aiFeaturesEnabled = organization?.aiFeaturesEnabled;

  const { hasTracingConfigured } = useTracingCheck(projectId);

  // PostHog is the external system: one view per project shown, once it is
  // known whether the project has traces.
  const viewedProjectIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (
      aiFeaturesEnabled === undefined ||
      hasTracingConfigured === undefined ||
      viewedProjectIdRef.current === projectId
    ) {
      return;
    }

    viewedProjectIdRef.current = projectId;
    capture("in_app_agent:home_viewed", {
      aiFeaturesEnabled,
      hasTraces: hasTracingConfigured,
    });
  }, [aiFeaturesEnabled, capture, hasTracingConfigured, projectId]);
  const hasSetupTracingAccess = useHasProjectAccess({
    projectId,
    scope: "apiKeys:CUD",
  });

  const { timeRange, setTimeRange } = useDashboardDateRange();
  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange) ?? undefined,
    [timeRange],
  );
  const dataHistoryLock = useDataHistoryLock(absoluteTimeRange?.from);
  const metricsVersion: ViewVersion = readPath === "v4" ? "v2" : "v1";

  // Home has no filter controls here, so the cards have a fixed scope: the
  // environments shown by default and no other filter.
  const { environmentOptions, isReady: isEnvironmentOptionsReady } =
    useEnvironmentFilterOptionsCache({ projectId, timeRange });
  const filterState: FilterState = useMemo(
    () =>
      convertSelectedEnvironmentsToFilter(
        ["environment"],
        environmentOptions.filter(isEnvironmentVisibleByDefault),
      ),
    [environmentOptions],
  );

  const homeDashboard = api.dashboard.getHomeDashboard.useQuery(
    { projectId },
    { enabled: Boolean(projectId), retry: false },
  );

  const schedulerStore = useDashboardQueryScheduler({
    maxConcurrent: getDashboardQuerySchedulerMaxConcurrent(timeRange),
    resetKey: [
      projectId,
      metricsVersion,
      absoluteTimeRange?.from.toISOString() ?? "",
      absoluteTimeRange?.to.toISOString() ?? "",
      JSON.stringify(filterState),
    ].join("|"),
  });

  return (
    <DashboardQuerySchedulerProvider
      store={schedulerStore}
      keepsToPlanHistory
      shouldBucketQueriesByTimeRange={!("from" in timeRange)}
    >
      <Page headerProps={{ title: "Home", hideTitleRow: true }}>
        <HomeTimeRangePicker
          timeRange={timeRange}
          onTimeRangeChange={setTimeRange}
        />
        <div className="bg-background h-full overflow-y-auto">
          <div className="mx-auto flex min-h-full w-full max-w-7xl flex-col px-6 pt-3 pb-6">
            {dataHistoryLock && <DataHistoryNote {...dataHistoryLock} />}
            <InAppAgentInlineAskProvider
              source="home_composer"
              entryPoint="home_composer"
            >
              <div className="flex flex-1 flex-col justify-center py-18">
                <InAppAgentHomeComposer />
              </div>
              <HomeAtAGlance
                projectId={projectId}
                dashboard={{
                  id:
                    homeDashboard.data?.homeDashboardId ??
                    LANGFUSE_HOME_DASHBOARD_ID,
                  name: homeDashboard.data?.dashboard?.name ?? "Langfuse Home",
                }}
                filterState={filterState}
                timeRange={timeRange}
                dateRange={absoluteTimeRange}
                metricsVersion={metricsVersion}
                tableVersion={readPath}
                isLoading={!isEnvironmentOptionsReady}
                hasTracingConfigured={hasTracingConfigured}
                setupTracingHref={
                  hasSetupTracingAccess
                    ? `/project/${projectId}/traces`
                    : undefined
                }
              />
            </InAppAgentInlineAskProvider>
          </div>
        </div>
      </Page>
    </DashboardQuerySchedulerProvider>
  );
}
