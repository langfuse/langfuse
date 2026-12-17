import { useState, type ComponentProps, type ReactNode } from "react";
import { api, type RouterOutputs } from "@/src/utils/api";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useChannelSelectorData } from "@/src/features/slack/hooks/useChannelSelectorData";
import { useSlackConnect } from "@/src/features/slack/hooks/useSlackConnect";
import { useSlackTestMessage } from "@/src/features/slack/hooks/useSlackTestMessage";

import {
  HaloAutomationDialog,
  type HaloAutomationSlackState,
} from "./HaloAutomationDialog";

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

function useHaloAutomationSlackState(
  projectId: string,
): HaloAutomationSlackState {
  const canManageIntegration = useHasProjectAccess({
    projectId,
    scope: "integrations:CRUD",
  });
  const integration = api.slack.getIntegrationStatus.useQuery({ projectId });
  const isConnected = integration.data?.isConnected === true;
  const { canListChannels, ...channelSelector } = useChannelSelectorData(
    projectId,
    isConnected,
  );
  const { connect, connectError, isConnecting, canConnect } = useSlackConnect({
    projectId,
    shouldToast: false,
    onSuccess: () => integration.refetch(),
  });
  const { sendTestMessage, isPending: isTesting } = useSlackTestMessage({
    projectId,
    shouldToast: false,
  });

  if (integration.isPending) {
    return { status: "loading" };
  }
  if (!isConnected) {
    return {
      status: "disconnected",
      canManageIntegration,
      canConnect: canConnect && canManageIntegration,
      connectError,
      isConnecting,
      onConnect: connect,
    };
  }
  return {
    status: "connected",
    channelSelector: { ...channelSelector, disabled: !canListChannels },
    isTesting,
    onTestChannel: sendTestMessage,
  };
}

function HaloAutomationDialogContent({
  projectId,
  automation,
  onClose,
}: {
  projectId: string;
  automation?: Pick<
    RouterOutputs["inAppAgent"]["automations"]["detail"],
    | "id"
    | "triggers"
    | "timeZone"
    | "instruction"
    | "name"
    | "notificationDestination"
  >;
  onClose: () => void;
}) {
  const utils = api.useUtils();
  const slack = useHaloAutomationSlackState(projectId);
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
      slack={slack}
      initialValues={{
        ...initialSchedule,
        name: automation?.name ?? "",
        instruction: automation?.instruction ?? "",
        notificationDestination: automation?.notificationDestination
          ? {
              type: automation.notificationDestination.type,
              enabled: automation.notificationDestination.enabled,
              channelId: automation.notificationDestination.channelId,
              channelName: automation.notificationDestination.channelName,
            }
          : null,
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
