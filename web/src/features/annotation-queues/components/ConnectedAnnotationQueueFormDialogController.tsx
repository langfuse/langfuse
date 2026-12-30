import { type ReactNode, useState } from "react";
import { type CreateQueueWithAssignments } from "@langfuse/shared";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { ConnectedCreateProjectMemberDialogController } from "@/src/features/rbac/components/ConnectedCreateProjectMemberDialogController";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { AnnotationQueueFormDialogContent } from "@/src/features/annotation-queues/components/AnnotationQueueFormDialogContent";
import { QueueScoreConfigFields } from "./QueueScoreConfigFields";
import { useWatchedPromiseCallback } from "@/src/hooks/useWatchedPromiseCallback";
import { api, type RouterInputs, type RouterOutputs } from "@/src/utils/api";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { useQueueUserAssignments } from "../hooks/useQueueUserAssignments";
import { ConnectedAnnotationQueueSessionViewSettings } from "./ConnectedAnnotationQueueSessionViewSettings";

export function ConnectedAnnotationQueueFormDialogController(
  props: ConnectedAnnotationQueueFormDialogControllerProps,
) {
  const { projectId, onSuccess, mode, children } = props;
  const hasQueueAccess = useHasProjectAccess({
    projectId,
    scope: "annotationQueues:CUD",
  });
  const disabled = hasQueueAccess
    ? undefined
    : { reason: `You don't have permission to ${mode} annotation queues.` };
  // Outside the queue dialog: inside it, the invite controller's dialog root would capture the queue dialog's parts.
  return (
    <ConnectedCreateProjectMemberDialogController surface="annotation_queue_assignment">
      {({ hasAccess: canInvite, openInviteDialog }) => (
        <DialogController
          renderDialog={({ closeDialog, isOpen }) =>
            hasQueueAccess ? (
              <ConnectedAnnotationQueueDialogData
                projectId={projectId}
                queueId={mode === "edit" ? props.queueId : undefined}
                mode={mode}
                isOpen={isOpen}
                onSuccess={onSuccess}
                closeDialog={closeDialog}
                onInvite={canInvite ? openInviteDialog : undefined}
              />
            ) : null
          }
        >
          {({ openDialog }) =>
            children({
              disabled,
              openDialog: () => {
                if (hasQueueAccess) openDialog();
              },
            })
          }
        </DialogController>
      )}
    </ConnectedCreateProjectMemberDialogController>
  );
}

function ConnectedAnnotationQueueDialogData({
  projectId,
  queueId,
  mode,
  isOpen,
  onSuccess,
  closeDialog,
  onInvite,
}: {
  projectId: string;
  queueId: string | undefined;
  mode: "create" | "edit";
  isOpen: boolean;
  onSuccess: (queueId: string) => void;
  closeDialog: () => void;
  /** Opens the invite dialog; set only for someone who may invite. */
  onInvite: ((opener: HTMLElement) => void) | undefined;
}) {
  const [createdQueueId, setCreatedQueueId] = useState<string>();
  const [selectedSessionViewId, setSelectedSessionViewId] = useState<
    string | null | undefined
  >();
  const userAssignments = useQueueUserAssignments({
    projectId,
    queueId: queueId ?? createdQueueId,
  });
  const hasQueueAssignmentsReadAccess = useHasProjectAccess({
    projectId,
    scope: "annotationQueueAssignments:read",
  });
  const { queueQuery, configsQuery, allQueueNamesAndIds } = useQueueFormData({
    projectId,
    queueId,
    mode,
    isOpen,
  });
  const utils = api.useUtils();
  const createQueueMutation = api.annotationQueues.create.useMutation();
  const editQueueMutation = api.annotationQueues.update.useMutation();
  const createQueueAssignmentsMutation =
    api.annotationQueueAssignments.createMany.useMutation();
  const [handleSubmit, isSubmitting] = useWatchedPromiseCallback(
    async (data: CreateQueueWithAssignments) => {
      try {
        const targetQueueId = await saveQueueWithAssignments({
          data,
          projectId,
          existingQueueId: queueId ?? createdQueueId,
          includeScoreConfigs: mode === "create",
          createQueue: createQueueMutation.mutateAsync,
          updateQueue: editQueueMutation.mutateAsync,
          assignUsers: createQueueAssignmentsMutation.mutateAsync,
          onQueueCreated: setCreatedQueueId,
        });
        await Promise.all([
          utils.annotationQueues.invalidate(),
          utils.annotationQueueAssignments.invalidate(),
        ]);
        setCreatedQueueId(undefined);
        onSuccess(targetQueueId);
        closeDialog();
      } catch (error) {
        showErrorToast(
          "Operation failed",
          "Failed to create or update queue or assign users. Please try again.",
          classifyTrpcToastError(error, "annotation_queue.save"),
        );
      }
    },
    [
      createQueueAssignmentsMutation,
      createQueueMutation,
      editQueueMutation,
      createdQueueId,
      closeDialog,
      onSuccess,
      projectId,
      queueId,
      mode,
      utils.annotationQueueAssignments,
      utils.annotationQueues,
    ],
  );
  const initialValues = prepareQueueFormValues(mode, queueQuery.data);
  const configs = configsQuery.data?.configs;
  const queues = allQueueNamesAndIds.data;
  if ((mode === "create" && !configs) || !initialValues || !queues) {
    return (
      <Dialog
        title={mode === "edit" ? "Queue settings" : "New annotation queue"}
      >
        <Dialog.Body>
          <div className="bg-skeleton h-64 w-full rounded-md" />
        </Dialog.Body>
      </Dialog>
    );
  }
  return (
    <ConnectedAnnotationQueueSessionViewSettings
      projectId={projectId}
      value={
        selectedSessionViewId === undefined
          ? (initialValues.sessionViewId ?? null)
          : selectedSessionViewId
      }
      onChange={setSelectedSessionViewId}
      disabled={isSubmitting}
    >
      {(sessionViewSettings) => (
        <AnnotationQueueFormDialogContent
          mode={mode}
          initialValues={initialValues}
          sessionViewSettings={sessionViewSettings}
          userAssignments={{
            ...userAssignments,
            onInvite,
          }}
          queueNames={queues
            .filter((queue) => queue.id !== (queueId ?? createdQueueId))
            .map((queue) => queue.name)}
          hasQueueAssignmentsReadAccess={hasQueueAssignmentsReadAccess}
          isSubmitting={isSubmitting}
          onSubmit={handleSubmit}
          submitLabel={mode === "edit" ? "Save queue" : "Create queue"}
        >
          {({ value, onChange }) => (
            <QueueScoreConfigFields
              projectId={projectId}
              configs={configs ?? []}
              value={value}
              onChange={onChange}
              disabled={isSubmitting}
              warnOnRemoval={false}
            />
          )}
        </AnnotationQueueFormDialogContent>
      )}
    </ConnectedAnnotationQueueSessionViewSettings>
  );
}

function useQueueFormData({
  projectId,
  queueId,
  mode,
  isOpen,
}: {
  projectId: string;
  queueId: string | undefined;
  mode: "create" | "edit";
  isOpen: boolean;
}) {
  const queueQuery = api.annotationQueues.byId.useQuery(
    { projectId, queueId: queueId ?? "" },
    { enabled: mode === "edit" && isOpen },
  );
  const configsQuery = api.scoreConfigs.all.useQuery(
    { projectId },
    { enabled: isOpen && mode === "create" },
  );
  const allQueueNamesAndIds = api.annotationQueues.allNamesAndIds.useQuery(
    { projectId },
    { enabled: isOpen },
  );
  return { queueQuery, configsQuery, allQueueNamesAndIds };
}
function prepareQueueFormValues(
  mode: "create" | "edit",
  queue: RouterOutputs["annotationQueues"]["byId"] | undefined,
): CreateQueueWithAssignments | undefined {
  if (mode === "create") {
    return {
      name: "",
      scoreConfigIds: [],
      newAssignmentUserIds: [],
      sessionViewId: null,
    };
  }
  if (!queue) return undefined;
  return {
    name: queue.name ?? "",
    description: queue.description || undefined,
    scoreConfigIds: queue.scoreConfigs.map((config) => config.id),
    newAssignmentUserIds: [],
    sessionViewId: queue.sessionViewId ?? null,
  };
}

async function saveQueueWithAssignments({
  data,
  projectId,
  existingQueueId,
  includeScoreConfigs,
  createQueue,
  updateQueue,
  assignUsers,
  onQueueCreated,
}: {
  data: CreateQueueWithAssignments;
  projectId: string;
  existingQueueId: string | undefined;
  includeScoreConfigs: boolean;
  createQueue: (
    input: RouterInputs["annotationQueues"]["create"],
  ) => Promise<{ id: string }>;
  updateQueue: (
    input: RouterInputs["annotationQueues"]["update"],
  ) => Promise<unknown>;
  assignUsers: (
    input: RouterInputs["annotationQueueAssignments"]["createMany"],
  ) => Promise<unknown>;
  onQueueCreated: (queueId: string) => void;
}) {
  const queueData = {
    name: data.name,
    description: data.description,
    scoreConfigIds: data.scoreConfigIds,
    projectId,
    sessionViewId: data.sessionViewId ?? null,
  };
  let targetQueueId = existingQueueId;
  if (targetQueueId) {
    await updateQueue({
      ...queueData,
      scoreConfigIds: includeScoreConfigs ? data.scoreConfigIds : undefined,
      queueId: targetQueueId,
    });
  } else {
    const queue = await createQueue(queueData);
    targetQueueId = queue.id;
    onQueueCreated(targetQueueId);
  }
  if (data.newAssignmentUserIds.length > 0) {
    await assignUsers({
      projectId,
      queueId: targetQueueId,
      userIds: data.newAssignmentUserIds,
    });
  }
  return targetQueueId;
}

type ConnectedAnnotationQueueFormDialogControllerProps = {
  projectId: string;
  onSuccess: (queueId: string) => void;
  children: (control: {
    disabled: { reason: string } | undefined;
    openDialog: () => void;
  }) => ReactNode;
} & (
  | { mode: "create" }
  | {
      mode: "edit";
      queueId: string;
    }
);
