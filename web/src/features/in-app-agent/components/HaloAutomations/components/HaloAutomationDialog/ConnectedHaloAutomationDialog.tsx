import { useState, type ComponentProps, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import {
  getInAppAgentMcpToolRequiredScopes,
  IN_APP_AGENT_AUTOMATION_PREAPPROVABLE_MCP_TOOL_NAMES,
  isInAppAgentAutomationPreApprovableTool,
} from "@langfuse/shared/in-app-agent";
import { api, type RouterOutputs } from "@/src/utils/api";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { hasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";

import { HaloAutomationDialog } from "./HaloAutomationDialog";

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
    RouterOutputs["inAppAgent"]["automations"]["detail"],
    "id" | "triggers" | "timeZone" | "instruction" | "name" | "approvedTools"
  >;
  onClose: () => void;
}) {
  const session = useSession();
  const utils = api.useUtils();
  const [initialSchedule] = useState(() => ({
    triggers: automation?.triggers ?? ["0 9 * * *"],
    timeZone:
      automation?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  }));
  const availableApprovedTools =
    IN_APP_AGENT_AUTOMATION_PREAPPROVABLE_MCP_TOOL_NAMES.filter((toolName) =>
      getInAppAgentMcpToolRequiredScopes(toolName).every((scope) =>
        hasProjectAccess({ session: session.data, projectId, scope }),
      ),
    );
  const initialApprovedTools = (automation?.approvedTools ?? []).filter(
    (toolName) => isInAppAgentAutomationPreApprovableTool(toolName),
  );
  const onSuccess = async () => {
    await utils.inAppAgent.automations.invalidate();
    onClose();
  };
  const create = api.inAppAgent.automations.create.useMutation({ onSuccess });
  const save = api.inAppAgent.automations.save.useMutation({ onSuccess });

  return (
    <HaloAutomationDialog
      mode={automation ? "edit" : "create"}
      availableApprovedTools={availableApprovedTools}
      initialValues={{
        ...initialSchedule,
        name: automation?.name ?? "",
        instruction: automation?.instruction ?? "",
        approvedTools: initialApprovedTools,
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
