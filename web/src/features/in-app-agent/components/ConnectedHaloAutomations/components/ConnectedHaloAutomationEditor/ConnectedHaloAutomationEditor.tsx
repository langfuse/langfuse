import { useState } from "react";
import { api } from "@/src/utils/api";
import { useHaloAutomationEditorQueries } from "../../useHaloAutomationEditorQueries";
import { type HaloAutomation } from "../../types";
import { HaloAutomationForm } from "./components/HaloAutomationForm/HaloAutomationForm";

export function ConnectedHaloAutomationEditor({
  projectId,
  automation,
  onClose,
}: {
  projectId: string;
  automation?: Pick<
    HaloAutomation,
    | "id"
    | "cron"
    | "timeZone"
    | "instruction"
    | "maxDurationSeconds"
    | "capabilities"
  >;
  onClose: () => void;
}) {
  const utils = api.useUtils();
  const [initialSchedule] = useState(() => ({
    cron: automation?.cron ?? "0 9 * * *",
    timeZone:
      automation?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  const [previewInput, setPreviewInput] = useState(initialSchedule);
  const { preview, capabilities: availableCapabilities } =
    useHaloAutomationEditorQueries({
      projectId,
      ...previewInput,
    });
  const onSuccess = async () => {
    await utils.inAppAgent.automations.invalidate();
    onClose();
  };
  const create = api.inAppAgent.automations.create.useMutation({ onSuccess });
  const save = api.inAppAgent.automations.save.useMutation({ onSuccess });

  return (
    <HaloAutomationForm
      title={automation ? "Edit automation" : "New automation"}
      initialValues={{
        ...initialSchedule,
        instruction: automation?.instruction ?? "",
        maxDurationSeconds: automation?.maxDurationSeconds ?? 600,
        capabilities: automation?.capabilities ?? [],
      }}
      availableCapabilities={availableCapabilities.data}
      preview={preview.data}
      previewError={preview.error?.message}
      error={
        (create.error ?? save.error ?? availableCapabilities.error)?.message
      }
      isSaving={create.isPending || save.isPending}
      onPreview={setPreviewInput}
      onSubmit={(config) => {
        if (automation) {
          save.mutate({ ...config, projectId, automationId: automation.id });
          return;
        }
        create.mutate({ ...config, projectId });
      }}
      onClose={onClose}
    />
  );
}
