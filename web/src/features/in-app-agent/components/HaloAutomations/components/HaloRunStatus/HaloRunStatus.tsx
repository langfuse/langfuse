import { type ComponentProps } from "react";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";

const statuses: Record<
  string,
  Pick<ComponentProps<typeof Badge>, "text" | "color"> | undefined
> = {
  QUEUED: { text: "Queued", color: "filled" },
  RESERVED: { text: "Reserved", color: "filled" },
  RUNNING: { text: "Running", color: "info" },
  SUCCEEDED: { text: "Succeeded", color: "success" },
  FAILED: { text: "Failed", color: "error" },
  TIMED_OUT: { text: "Timed out", color: "error" },
  CANCELED: { text: "Canceled", color: "warning" },
  SKIPPED: { text: "Skipped", color: "filled" },
};

export function HaloRunStatus({
  status,
  reason,
}: {
  status: string;
  reason?: string | null;
}) {
  const badge = Object.hasOwn(statuses, status) ? statuses[status] : undefined;
  const reasonText = reason?.toLowerCase().replaceAll("_", " ");
  const statusBadge = (
    <Badge color={badge?.color ?? "filled"} text={badge?.text ?? status} />
  );
  if (!reasonText) {
    return statusBadge;
  }

  return (
    <Tooltip label={reasonText[0].toUpperCase() + reasonText.slice(1)}>
      {({ getTriggerProps }) => (
        <span {...getTriggerProps()} tabIndex={0} className="inline-flex">
          {statusBadge}
        </span>
      )}
    </Tooltip>
  );
}
