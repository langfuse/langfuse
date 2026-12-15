import { useState, type ReactNode } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { InAppAgentDisabledDialog } from "@/src/features/in-app-agent/components/InAppAgentDisabledDialog";
import { type InAppAgentEntryPoint } from "@/src/features/in-app-agent/components/InAppAiAgentProvider";

/**
 * Opens from any Halo entry point while the organization has AI features off.
 * Stays open while AI features are being enabled.
 */
export function InAppAgentDisabledDialogController({
  organizationId,
  onEnabled,
  children,
}: {
  organizationId: string | undefined;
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
          entryPoint={entryPoint}
          isEnabling={isEnabling}
          onEnablingChange={setIsEnabling}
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
