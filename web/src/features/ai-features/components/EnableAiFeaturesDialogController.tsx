import { useState, type ReactNode } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  type AiFeaturesEntryPoint,
  EnableAiFeaturesDialog,
} from "@/src/features/ai-features/components/EnableAiFeaturesDialog";
import { HALO_REQUIREMENT } from "@/src/features/ai-features/components/EnableAiFeaturesDialogView";

/**
 * Opens from any AI feature while the organization has AI features off.
 * Stays open while AI features are being enabled.
 */
export function EnableAiFeaturesDialogController({
  organizationId,
  requirement = HALO_REQUIREMENT,
  onEnabled,
  children,
}: {
  organizationId: string | undefined;
  /** One sentence naming what needs AI features. Names Halo by default. */
  requirement?: string;
  /** Called once AI features are on and the session knows it. */
  onEnabled?: () => void;
  children: (control: {
    openDialog: (entryPoint: AiFeaturesEntryPoint) => void;
  }) => ReactNode;
}) {
  // Covers the session refresh after the mutation as well.
  const [isEnabling, setIsEnabling] = useState(false);

  return (
    <DialogController<AiFeaturesEntryPoint>
      onBeforeClose={() => !isEnabling}
      renderDialog={({ state: entryPoint, closeDialog }) => (
        <EnableAiFeaturesDialog
          organizationId={organizationId}
          entryPoint={entryPoint}
          requirement={requirement}
          isEnabling={isEnabling}
          onEnablingChange={setIsEnabling}
          onEnabled={() => {
            closeDialog();
            onEnabled?.();
          }}
        />
      )}
    >
      {({ openDialog }) => children({ openDialog })}
    </DialogController>
  );
}
