"use client";

import { ConnectedHaloAutomationsShell } from "./ConnectedHaloAutomationsShell";
import { ConnectedHaloAutomationOverview } from "./components/HaloAutomationOverview/ConnectedHaloAutomationOverview";

export function ConnectedHaloAutomationsPage() {
  return (
    <ConnectedHaloAutomationsShell title="Halo automations">
      {({ projectId, overviewHref }) => (
        <ConnectedHaloAutomationOverview
          key={projectId}
          projectId={projectId}
          overviewHref={overviewHref}
        />
      )}
    </ConnectedHaloAutomationsShell>
  );
}
