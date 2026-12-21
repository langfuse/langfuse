import { Plus } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { EmptyState } from "@/src/components/illustrations/EmptyState/EmptyState";

type HaloAutomationsEmptyStateProps = {
  canManage: boolean;
  onCreateAutomation: () => void;
};

export function HaloAutomationsEmptyState({
  canManage,
  onCreateAutomation,
}: HaloAutomationsEmptyStateProps) {
  return (
    <div className="flex flex-1 flex-col items-center-safe justify-center-safe px-4 py-12">
      <EmptyState size="xl">
        <EmptyState.Illustration
          drawing="haloAutomations"
          motion="subtle"
          backdrop="grid"
          accent="highlight"
        />
        <EmptyState.Title level="h2">
          Automate recurring analysis with Halo
        </EmptyState.Title>
        <EmptyState.Description>
          Schedule Halo to inspect traces, surface regressions, and summarize
          what changed on your own cadence.
        </EmptyState.Description>
        <EmptyState.Actions>
          {canManage ? (
            <Button
              text="Create automation"
              icon={Plus}
              onClick={onCreateAutomation}
            />
          ) : (
            <p className="text-muted-foreground text-sm">
              You need write access to Halo automations to create one.
            </p>
          )}
        </EmptyState.Actions>
      </EmptyState>
    </div>
  );
}
