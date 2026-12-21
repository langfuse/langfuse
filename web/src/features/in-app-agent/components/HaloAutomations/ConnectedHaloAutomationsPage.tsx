"use client";

import { useEffect } from "react";
import { useRouter } from "next/router";
import { ConnectedHaloAutomationsShell } from "./ConnectedHaloAutomationsShell";
import { ConnectedHaloAutomationOverview } from "./components/HaloAutomationOverview/ConnectedHaloAutomationOverview";

export function ConnectedHaloAutomationsPage() {
  const router = useRouter();
  const legacyAutomationId =
    typeof router.query.automationId === "string" && router.query.automationId
      ? router.query.automationId
      : null;

  return (
    <ConnectedHaloAutomationsShell title="Halo automations">
      {({ projectId, overviewHref }) =>
        legacyAutomationId ? (
          <LegacyDetailRedirect
            targetHref={`${overviewHref}/${encodeURIComponent(legacyAutomationId)}`}
          />
        ) : (
          <ConnectedHaloAutomationOverview
            key={projectId}
            projectId={projectId}
            overviewHref={overviewHref}
          />
        )
      }
    </ConnectedHaloAutomationsShell>
  );
}

function LegacyDetailRedirect({ targetHref }: { targetHref: string }) {
  const router = useRouter();

  // Synchronizes legacy ?automationId= URLs to the nested detail route.
  useEffect(() => {
    router.replace(targetHref);
  }, [router, targetHref]);

  return <p role="status">Redirecting to automation…</p>;
}
