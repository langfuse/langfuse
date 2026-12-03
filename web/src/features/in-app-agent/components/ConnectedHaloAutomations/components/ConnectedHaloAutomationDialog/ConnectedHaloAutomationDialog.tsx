import { useState } from "react";
import { api } from "@/src/utils/api";
import { type HaloAutomation } from "../../types";
import { type ComponentProps, type ReactNode } from "react";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";

import { HaloAutomationDialog } from "./components/HaloAutomationDialog/HaloAutomationDialog";

export function ConnectedHaloAutomationDialog({
  projectId,
  automation,
  children,
}: Pick<
  ComponentProps<typeof HaloAutomationDialogContent>,
  "projectId" | "automation"
> & {
  children: (openDialog: () => void) => ReactNode;
}) {
  return (
    <DialogController
      renderDialog={({ closeDialog }) => (
        <HaloAutomationDialogContent
          projectId={projectId}
          automation={automation}
          onClose={closeDialog}
        />
      )}
    >
      {({ openDialog }) => children(openDialog)}
    </DialogController>
  );
}

function HaloAutomationDialogContent({
  projectId,
  automation,
  onClose,
}: {
  projectId: string;
  automation?: Pick<
    HaloAutomation,
    "id" | "triggers" | "timeZone" | "instruction" | "name"
  >;
  onClose: () => void;
}) {
  const utils = api.useUtils();
  const [initialSchedule] = useState(() => ({
    triggers: automation?.triggers ?? ["0 9 * * *"],
    timeZone:
      automation?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  const onSuccess = async () => {
    await utils.inAppAgent.automations.invalidate();
    onClose();
  };
  const create = api.inAppAgent.automations.create.useMutation({ onSuccess });
  const save = api.inAppAgent.automations.save.useMutation({ onSuccess });

  return (
    <HaloAutomationDialog
      mode={automation ? "edit" : "create"}
      initialValues={{
        ...initialSchedule,
        name: automation?.name ?? "",
        instruction: automation?.instruction ?? "",
      }}
      error={(create.error ?? save.error)?.message}
      isSaving={create.isPending || save.isPending}
      onSubmit={(config) => {
        if (automation) {
          save.mutate({ ...config, projectId, automationId: automation.id });
          return;
        }
        create.mutate({ ...config, projectId });
      }}
    />
  );
}
