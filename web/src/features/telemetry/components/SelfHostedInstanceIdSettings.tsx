import Header from "@/src/components/layouts/header";
import { Card } from "@/src/components/design-system/Card/Card";
import { CopyIconButton } from "@/src/components/design-system/CopyIconButton/CopyIconButton";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import {
  describeMissingInstanceId,
  useSelfHostedInstanceId,
  type SelfHostedInstanceIdState,
} from "@/src/features/telemetry/useSelfHostedInstanceId";

function InstanceIdValue({ state }: { state: SelfHostedInstanceIdState }) {
  if (state.status === "available") {
    return (
      <>
        <code className="font-mono text-sm break-all">{state.instanceId}</code>
        <CopyIconButton
          value={state.instanceId}
          tooltipLabel="Copy instance ID"
        />
      </>
    );
  }
  if (state.status === "loading") {
    return (
      <span
        className="font-mono text-sm"
        aria-label={describeMissingInstanceId(state)}
      >
        <SkeletonText length={36} />
      </span>
    );
  }
  return (
    <span className="text-muted-foreground text-sm">
      {describeMissingInstanceId(state)}
    </span>
  );
}

function SelfHostedInstanceIdCard({
  state,
}: {
  state: SelfHostedInstanceIdState;
}) {
  return (
    <Card>
      <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-bold">Instance ID</span>
          <p className="text-muted-foreground text-sm">
            Identifies this Langfuse deployment, not only this organization.
            Langfuse support may ask for it.
          </p>
        </div>
        <div
          className="flex min-w-0 items-center gap-1"
          aria-busy={state.status === "loading"}
        >
          <InstanceIdValue state={state} />
        </div>
      </div>
    </Card>
  );
}

/** Instance id card for organization settings. Render only on self-hosted deployments. */
export function SelfHostedInstanceIdSettings() {
  const state = useSelfHostedInstanceId();
  return (
    <div>
      <Header title="Self-hosted instance" />
      <SelfHostedInstanceIdCard state={state} />
    </div>
  );
}
