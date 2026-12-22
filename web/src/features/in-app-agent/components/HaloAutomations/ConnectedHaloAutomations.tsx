import { useRouter } from "next/router";
import Link from "next/link";
import { ConnectedHaloAutomationDetail } from "./components/HaloAutomationDetail/ConnectedHaloAutomationDetail";
import { ConnectedHaloAutomationOverview } from "./components/HaloAutomationOverview/ConnectedHaloAutomationOverview";

export function ConnectedHaloAutomations({ projectId }: { projectId: string }) {
  const { query } = useRouter();
  const overviewHref = `/project/${encodeURIComponent(projectId)}/halo/automations`;
  const automationId = query.automationId;

  if (typeof automationId === "string" && automationId) {
    return (
      <div className="space-y-4">
        <Link
          href={overviewHref}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-2 text-sm hover:underline"
        >
          <span aria-hidden="true">←</span>
          Back to Halo automations
        </Link>
        <ConnectedHaloAutomationDetail
          key={automationId}
          projectId={projectId}
          automationId={automationId}
        />
      </div>
    );
  }

  return (
    <ConnectedHaloAutomationOverview
      projectId={projectId}
      overviewHref={overviewHref}
    />
  );
}
