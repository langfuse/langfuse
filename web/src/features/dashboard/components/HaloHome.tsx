import { useEffect, useRef, useSyncExternalStore } from "react";
import { useRouter } from "next/router";
import { useSession } from "next-auth/react";

import Page from "@/src/components/layouts/Page";
import { HomeBannerCarouselView } from "@/src/features/dashboard/components/HomeBannerCarouselView";
import { HomeGlance } from "@/src/features/dashboard/components/HomeGlance";
import { HomeJumpBack } from "@/src/features/dashboard/components/HomeJumpBack";
import { HomeWidgets } from "@/src/features/dashboard/components/HomeWidgets";
import { useTracingCheck } from "@/src/features/dashboard/hooks/useTracingCheck";
import { InAppAgentHomeComposer } from "@/src/features/in-app-agent/components/InAppAgentHomeComposer";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useRecentViews } from "@/src/features/recent-views/useRecentViews";
import { useCanViewTopics } from "@/src/features/topics/topicsAccess";

import styles from "./HaloHome.module.css";

const subscribeToNothing = () => () => undefined;
/** The shared demo account; its name is not a person's, so the greeting leaves it out. */
const DEMO_USER_EMAIL = "demo@langfuse.com";
const greetingNow = () => {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  return hour < 18 ? "Good afternoon" : "Good evening";
};

/**
 * Home for people who have Halo: a greeting, the box that searches and asks,
 * a banner, the project's numbers with a few dashboard widgets, and a way
 * back to the last dashboard.
 */
export function HaloHome() {
  const router = useRouter();
  const projectId = router.query.projectId as string;

  // The browser's clock decides the greeting, so the server renders none.
  const greeting = useSyncExternalStore(
    subscribeToNothing,
    greetingNow,
    () => null,
  );

  const user = useSession().data?.user;
  const firstName =
    user?.email === DEMO_USER_EMAIL
      ? undefined
      : user?.name?.trim().split(/\s+/)[0];
  const canReadDashboards = useHasProjectAccess({
    projectId,
    scope: "dashboards:read",
  });
  const lastDashboard = useRecentViews(projectId)[0];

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

  // One hover per banner slide for each project shown.
  const hoveredSlidesRef = useRef(new Set<string>());

  return (
    <Page headerProps={{ title: "Home", hideTitleRow: true }}>
      <div className="bg-background h-full overflow-y-auto">
        <div className="relative flex min-h-full flex-col">
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-0 ${styles.dots}`}
          />
          <div className="@container/home relative flex flex-1 flex-col items-center px-4 pt-20 pb-32 sm:px-6">
            <div className="flex w-full max-w-220 flex-col gap-10">
              <div className="flex flex-col gap-5">
                <h1 className="min-h-7 text-xl font-bold">
                  {greeting &&
                    (firstName ? `${greeting}, ${firstName}` : greeting)}
                </h1>
                <InAppAgentHomeComposer />
              </div>
              <HomeBannerCarouselView
                topicsHref={
                  canViewTopics ? `/project/${projectId}/topics` : undefined
                }
                onBeforeSlideOpen={(slide) => {
                  capture("in_app_agent:home_banner_click", { slide });
                }}
                onSlideHover={(slide) => {
                  const hoverKey = `${projectId}:${slide}`;
                  if (hoveredSlidesRef.current.has(hoverKey)) {
                    return;
                  }

                  hoveredSlidesRef.current.add(hoverKey);
                  capture("in_app_agent:home_banner_hover", { slide });
                }}
                onAfterSlideSwitch={(slide) => {
                  capture("in_app_agent:home_banner_slide_switch", { slide });
                }}
              />
              <div className="flex flex-col gap-3">
                <HomeGlance projectId={projectId} />
                {canReadDashboards && <HomeWidgets projectId={projectId} />}
              </div>
              {canReadDashboards && lastDashboard && (
                <HomeJumpBack dashboard={lastDashboard} />
              )}
            </div>
          </div>
        </div>
      </div>
    </Page>
  );
}
