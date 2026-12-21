"use client";

import { useRouter } from "next/router";
import { RouteParamsPendingFallback } from "@/src/components/RouteParamsPendingFallback/RouteParamsPendingFallback";
import { ConnectedHaloAutomationsShell } from "./ConnectedHaloAutomationsShell";
import { ConnectedHaloAutomationDetail } from "./components/HaloAutomationDetail/ConnectedHaloAutomationDetail";

export function ConnectedHaloAutomationDetailPage() {
  const router = useRouter();
  const automationId =
    typeof router.query.automationId === "string" && router.query.automationId
      ? router.query.automationId
      : null;

  return (
    <ConnectedHaloAutomationsShell
      title="Halo automation"
      nestedBreadcrumbName="Details"
      layout="fixed"
    >
      {({ projectId }) =>
        automationId ? (
          <ConnectedHaloAutomationDetail
            key={automationId}
            projectId={projectId}
            automationId={automationId}
          />
        ) : (
          <RouteParamsPendingFallback />
        )
      }
    </ConnectedHaloAutomationsShell>
  );
}
