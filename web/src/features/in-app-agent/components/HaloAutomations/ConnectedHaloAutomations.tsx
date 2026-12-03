import { useRouter } from "next/router";
import Link from "next/link";
import { ConnectedHaloAutomationDetail } from "./components/HaloAutomationDetail/ConnectedHaloAutomationDetail";
import { ConnectedHaloAutomationOverview } from "./components/HaloAutomationOverview/ConnectedHaloAutomationOverview";

export function ConnectedHaloAutomations({ projectId }: { projectId: string }) {
  const { query } = useRouter();
  const overviewHref = `/project/${projectId}/settings/halo-automations`;
  const automationId = query.automationId;

  if (typeof automationId === "string" && automationId) {
    return (
      <div className="space-y-4">
        <Link href={overviewHref} className="text-sm underline">
          Back to Halo Automations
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
