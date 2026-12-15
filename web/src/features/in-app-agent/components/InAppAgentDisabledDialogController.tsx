import { useState, type ReactNode } from "react";

import type { InAppAgentAvailabilityDecision } from "@langfuse/shared/in-app-agent";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { InAppAgentDisabledDialog } from "@/src/features/in-app-agent/components/InAppAgentDisabledDialog";
import { type InAppAgentEntryPoint } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";

/**
 * Opens from any Halo entry point while Halo is unavailable (AI features off,
 * no model configured, or a configured Halo LLM connection is blocked).
 * Stays open while AI features are being enabled.
 */
export function InAppAgentDisabledDialogController({
  organizationId,
  projectId,
  availability,
  onEnabled,
  children,
}: {
  organizationId: string | undefined;
  projectId?: string;
  availability?: InAppAgentAvailabilityDecision | null;
  /** Called once AI features are on and the session knows it. */
  onEnabled: () => void;
  children: (control: {
    openDialog: (entryPoint: InAppAgentEntryPoint) => void;
  }) => ReactNode;
}) {
  // Covers the session refresh after the mutation as well.
  const [isEnabling, setIsEnabling] = useState(false);

  return (
    <DialogController<InAppAgentEntryPoint>
      onBeforeClose={() => !isEnabling}
      renderDialog={({ state: entryPoint, closeDialog }) => (
        <InAppAgentDisabledDialog
          organizationId={organizationId}
          projectId={projectId}
          availability={availability}
          entryPoint={entryPoint}
          isEnabling={isEnabling}
          onEnablingChange={setIsEnabling}
          onNavigate={closeDialog}
          onEnabled={() => {
            closeDialog();
            onEnabled();
          }}
        />
      )}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}
