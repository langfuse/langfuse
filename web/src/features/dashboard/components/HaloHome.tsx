import { useCallback, useEffect, useRef } from "react";
import { useRouter } from "next/router";

import Page from "@/src/components/layouts/Page";
import { HomeBannerCarouselView } from "@/src/features/dashboard/components/HomeBannerCarouselView";
import { useTracingCheck } from "@/src/features/dashboard/hooks/useTracingCheck";
import { InAppAgentHomeComposer } from "@/src/features/in-app-agent/components/InAppAgentHomeComposer";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useQueryProjectOrOrganization } from "@/src/features/projects/hooks";
import { useCanViewTopics } from "@/src/features/topics/topicsAccess";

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

  // One hover per banner slide for each project shown.
  const hoveredSlidesRef = useRef(new Set<string>());

  // The Ask field's growth stays out of the centring, so the content keeps its
  // top and only what is under the field moves down.
  const contentRef = useRef<HTMLDivElement | null>(null);
  const pinContentTop = useCallback((growthPx: number) => {
    if (contentRef.current) {
      contentRef.current.style.marginBottom = `${-growthPx}px`;
    }
  }, []);

  return (
    <Page headerProps={{ title: "Home", hideTitleRow: true }}>
      <div className="bg-background h-full overflow-y-auto">
        <div className="relative flex min-h-full flex-col">
          <div
            aria-hidden
            className={`pointer-events-none absolute inset-0 ${styles.dots}`}
          />
          {/* More room below than above: the content sits a little above the
              middle, where it reads as centred. */}
          <div className="relative flex flex-1 flex-col items-center justify-center px-4 pt-16 pb-32 sm:px-6">
            <div
              ref={contentRef}
              className="flex w-full max-w-190 flex-col gap-18"
            >
              <InAppAgentHomeComposer onFieldGrowthChange={pinContentTop} />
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
                onBeforeSlideSwitch={(slide) => {
                  capture("in_app_agent:home_banner_slide_switch", { slide });
                }}
              />
            </div>
          </div>
        </div>
      </div>
    </Page>
  );
}
