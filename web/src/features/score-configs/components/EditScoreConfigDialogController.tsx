/* eslint-disable @repo/no-length-as-boolean */
import { type ReactNode } from "react";

import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { UpsertScoreConfigDialogContent } from "@/src/features/score-configs/components/UpsertScoreConfigDialogContent";
import { type UpdateConfig } from "@/src/features/score-configs/lib/upsertFormTypes";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";

export function EditScoreConfigDialogController({
  projectId,
  children,
}: {
  projectId: string;
  children: (control: {
    disabled: { reason: string } | undefined;
    openDialog: (defaultValues: UpdateConfig) => void;
  }) => ReactNode;
}) {
  const capture = usePostHogClientCapture();
  const hasAccess = useHasProjectAccess({
    projectId,
    scope: "scoreConfigs:CUD",
  });
  const utils = api.useUtils();
  const mutation = api.scoreConfigs.update.useMutation({
    onSuccess: () =>
      Promise.all([
        utils.scoreConfigs.invalidate(),
        utils.annotationQueues.invalidate(),
      ]),
    onError: (error) => reportTrpcErrorWithoutToast(error, "score-configs"),
  });
  const disabled = hasAccess
    ? undefined
    : { reason: "You don't have permission to edit score configs." };

  return (
    <DialogController<UpdateConfig>
      renderDialog={({ state: defaultValues, closeDialog }) => (
        <UpsertScoreConfigDialogContent
          key={defaultValues.id}
          mode="edit"
          defaultValues={defaultValues}
          onSubmit={async (values) => {
            await mutation.mutateAsync({
              ...values,
              projectId,
              id: defaultValues.id,
              description: values.description ?? null,
              // An emptied field is undefined, which the API reads as unchanged.
              minValue: values.minValue ?? null,
              maxValue: values.maxValue ?? null,
              categories: values.categories?.length
                ? values.categories
                : undefined,
            });
            capture("score_configs:update_form_submit", {
              dataType: values.dataType,
            });
          }}
          onFormSuccess={closeDialog}
        />
      )}
    >
      {({ openDialog }) => children({ disabled, openDialog })}
    </DialogController>
  );
}
