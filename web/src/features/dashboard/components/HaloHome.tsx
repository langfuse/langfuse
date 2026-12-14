import { useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/router";

import Page from "@/src/components/layouts/Page";
import { HomeBannerCarouselView } from "@/src/features/dashboard/components/HomeBannerCarouselView";
import { HomeTimeRangePicker } from "@/src/features/dashboard/components/HomeTimeRangePicker";
import { useTracingCheck } from "@/src/features/dashboard/hooks/useTracingCheck";
import { InAppAgentHomeComposer } from "@/src/features/in-app-agent/components/InAppAgentHomeComposer";
import { InAppAgentInlineAskProvider } from "@/src/features/in-app-agent/components/InAppAgentInlineAskProvider";
import { DataHistoryNote } from "@/src/features/plan-locks/components/DataHistoryNote/DataHistoryNote";
import { useDataHistoryLock } from "@/src/features/plan-locks/hooks";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useCanViewTopics } from "@/src/features/topics/topicsAccess";
import { useDashboardDateRange } from "@/src/hooks/useDashboardDateRange";
import { toAbsoluteTimeRange } from "@/src/utils/date-range-utils";

import styles from "./HaloHome.module.css";

/** Home for people who have Halo: the Ask box, centred, over a banner. */
export function HaloHome() {
  const router = useRouter();
  const projectId = router.query.projectId as string;

  const capture = usePostHogClientCapture();
  const { organization } = useQueryProjectOrOrganization();
  const aiFeaturesEnabled = organization?.aiFeaturesEnabled;

  const { hasTracingConfigured } = useTracingCheck(projectId);
  const canViewTopics = useCanViewTopics(projectId);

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

  const { timeRange, setTimeRange } = useDashboardDateRange();
  const absoluteTimeRange = useMemo(
    () => toAbsoluteTimeRange(timeRange) ?? undefined,
    [timeRange],
  );
  const dataHistoryLock = useDataHistoryLock(absoluteTimeRange?.from);

  return (
    <Page headerProps={{ title: "Home", hideTitleRow: true }}>
      <HomeTimeRangePicker
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
      />
      <div className="bg-surface-sunken h-full overflow-y-auto">
        <div className="relative flex min-h-full flex-col">
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-0 ${styles.dots}`}
          />
          {dataHistoryLock && (
            <div className="relative px-6 pt-3">
              <DataHistoryNote {...dataHistoryLock} />
            </div>
          )}
          <div className="relative flex flex-1 flex-col items-center justify-center px-4 py-16 sm:px-6">
            <div className="flex w-full max-w-190 flex-col gap-18">
              <InAppAgentInlineAskProvider
                source="home_composer"
                entryPoint="home_composer"
              >
                <InAppAgentHomeComposer />
              </InAppAgentInlineAskProvider>
              <HomeBannerCarouselView
                topicsHref={
                  canViewTopics ? `/project/${projectId}/topics` : undefined
                }
                onSlideClick={(slide) => {
                  capture("in_app_agent:home_banner_click", { slide });
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </Page>
  );
}
