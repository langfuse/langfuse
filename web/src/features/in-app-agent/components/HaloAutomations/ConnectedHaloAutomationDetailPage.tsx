"use client";

import { useRouter } from "next/router";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { ConnectedHaloAutomationsGate } from "./ConnectedHaloAutomationsGate";
import { HaloAutomationsPage } from "./HaloAutomationsPage";
import { ConnectedHaloAutomationDetail } from "./components/HaloAutomationDetail/ConnectedHaloAutomationDetail";

export function ConnectedHaloAutomationDetailPage() {
  const router = useRouter();
  const automationId =
    typeof router.query.automationId === "string" && router.query.automationId
      ? router.query.automationId
      : null;

  return (
    <ConnectedHaloAutomationsGate
      fallbackTitle="Halo automation"
      nestedBreadcrumbName="Details"
    >
      {({ projectId, overviewHref, haloBreadcrumbHref }) =>
        automationId ? (
          <ConnectedHaloAutomationDetail
            key={automationId}
            projectId={projectId}
            automationId={automationId}
            overviewHref={overviewHref}
            haloBreadcrumbHref={haloBreadcrumbHref}
          />
        ) : (
          <HaloAutomationsPage
            title="Halo automation"
            haloBreadcrumbHref={haloBreadcrumbHref}
            overviewHref={overviewHref}
            nestedBreadcrumbName="Details"
            showBackToOverview
            layout="fixed"
          >
            <RouteParamsPendingFallback />
          </HaloAutomationsPage>
        )
      }
    </ConnectedHaloAutomationsGate>
  );
}
