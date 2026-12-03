import { useState } from "react";
import { Button } from "@/src/components/design-system/Button/Button";
import { ErrorPage } from "@/src/components/ErrorPage";
import { api } from "@/src/utils/api";
import { ConnectedHaloAutomationEditor } from "../ConnectedHaloAutomationEditor/ConnectedHaloAutomationEditor";
import { ConnectedHaloRunHistory } from "../ConnectedHaloRunHistory/ConnectedHaloRunHistory";

export function ConnectedHaloAutomationDetail({
  projectId,
  automationId,
}: {
  projectId: string;
  automationId: string;
}) {
  const [editing, setEditing] = useState(false);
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
        <h2>Instruction</h2>
        <p className="whitespace-pre-wrap">{automation.instruction}</p>
        <p>
          {automation.cron} · {automation.timeZone}
        </p>
        <p>
          {automation.deletedAt
            ? "Deleted"
            : automation.pausedAt
              ? "Paused"
              : "Active"}
        </p>
      </section>
      {!automation.deletedAt &&
        (editing ? (
          <ConnectedHaloAutomationEditor
            projectId={projectId}
            automation={automation}
            onClose={() => setEditing(false)}
          />
        ) : (
          <Button text="Edit automation" onClick={() => setEditing(true)} />
        ))}
      <ConnectedHaloRunHistory
        projectId={projectId}
        automationId={automationId}
      />
    </div>
  );
}
