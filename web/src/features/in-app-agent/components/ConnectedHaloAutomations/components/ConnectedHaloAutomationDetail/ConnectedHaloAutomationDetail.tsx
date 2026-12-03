import { ConnectedHaloAutomationDialog } from "../ConnectedHaloAutomationDialog/ConnectedHaloAutomationDialog";
import { describeSchedule } from "../../describeSchedule";
import { Button } from "@/src/components/design-system/Button/Button";
import { ErrorPage } from "@/src/components/ErrorPage";
import { api } from "@/src/utils/api";
import { ConnectedHaloRunHistory } from "../ConnectedHaloRunHistory/ConnectedHaloRunHistory";

export function ConnectedHaloAutomationDetail({
  projectId,
  automationId,
}: {
  projectId: string;
  automationId: string;
}) {
  const detail = api.inAppAgent.automations.detail.useQuery({
    projectId,
    automationId,
  });

  if (detail.isPending) return <p role="status">Loading automation…</p>;
  if (detail.isError) {
    return (
      <ErrorPage
        title="Automation unavailable"
        message="This automation could not be loaded."
      />
    );
  }

  const automation = detail.data;
  return (
    <div className="space-y-4">
      <section className="ph-no-capture space-y-2 rounded border p-4">
        <h2 className="font-semibold">{automation.name}</h2>
        <h3>Instruction</h3>
        <p className="whitespace-pre-wrap">{automation.instruction}</p>
        <ul>
          {automation.triggers.map((cron, index) => (
            <li key={`${index}-${cron}`}>{describeSchedule(cron) ?? cron}</li>
          ))}
        </ul>
        <p>{automation.timeZone}</p>
        <p>
          {automation.deletedAt
            ? "Deleted"
            : automation.pausedAt
              ? "Paused"
              : "Active"}
        </p>
      </section>
      {!automation.deletedAt && (
        <ConnectedHaloAutomationDialog
          projectId={projectId}
          automation={automation}
        >
          {(openDialog) => (
            <Button text="Edit automation" onClick={openDialog} />
          )}
        </ConnectedHaloAutomationDialog>
      )}
      <ConnectedHaloRunHistory
        projectId={projectId}
        automationId={automationId}
      />
    </div>
  );
}
