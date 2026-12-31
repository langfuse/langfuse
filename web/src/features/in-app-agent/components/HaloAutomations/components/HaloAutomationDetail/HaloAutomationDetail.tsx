import { type ComponentProps } from "react";
import type { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { type RouterOutputs } from "@/src/utils/api";
import {
  HaloAutomationForm,
  type HaloAutomationConfig,
} from "../HaloAutomationForm/HaloAutomationForm";
import { HaloRunTable } from "../HaloRunHistory/components/HaloRunTable/HaloRunTable";

export function getHaloAutomationStatus(
  automation: Pick<
    RouterOutputs["inAppAgent"]["automations"]["detail"],
    "deletedAt" | "pausedAt"
  >,
): ComponentProps<typeof Badge> {
  if (automation.deletedAt) {
    return { text: "Deleted", color: "filled" };
  }
  if (automation.pausedAt) {
    return { text: "Paused", color: "warning" };
  }
  return { text: "Active", color: "success" };
}

export function HaloAutomationDetail({
  automation,
  canManage,
  save,
  pauseToggleError,
  history,
  loadMoreHistory,
}: {
  automation: RouterOutputs["inAppAgent"]["automations"]["detail"];
  canManage: boolean;
  save: {
    onSubmit: (config: HaloAutomationConfig) => void;
    isSaving: boolean;
    error?: string;
  };
  pauseToggleError?: string;
  history: ComponentProps<typeof HaloRunTable>;
  loadMoreHistory?: { onClick: () => Promise<void>; loading: boolean };
}) {
  const isDeleted = Boolean(automation.deletedAt);
  const canEdit = canManage && automation.isOwner && !isDeleted;
  const formRevisionKey = JSON.stringify([
    automation.id,
    automation.name,
    automation.triggers,
    automation.timeZone,
    automation.instruction,
  ]);

  const header = pauseToggleError ? (
    <FormError announce message={pauseToggleError} />
  ) : undefined;

  const afterForm = automation.isOwner ? (
    <section className="bg-card space-y-3 rounded-lg border p-5">
      <h2 className="text-sm font-bold">Run history</h2>
      <HaloRunTable {...history} />
      {loadMoreHistory && (
        <Button variant="outline" text="Load more" {...loadMoreHistory} />
      )}
    </section>
  ) : undefined;

  return (
    <HaloAutomationForm
      key={formRevisionKey}
      mode="edit"
      readOnly={!canEdit}
      header={header}
      afterForm={afterForm}
      initialValues={{
        name: automation.name,
        triggers: automation.triggers,
        timeZone: automation.timeZone,
        instruction: automation.instruction,
      }}
      error={save.error}
      isSaving={save.isSaving}
      onSubmit={save.onSubmit}
    />
  );
}
