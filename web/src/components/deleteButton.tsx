/* eslint-disable @repo/no-style-props, @repo/component-file-structure */
import { useMemo, useState } from "react";
import { useRouter } from "next/router";
import { Button, type ButtonProps } from "@/src/components/ui/button";
import { LockIcon, TrashIcon } from "@langfuse/icons";
import { IconOnlyButton } from "@/src/components/IconOnlyButton";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { type ProjectScope } from "@langfuse/shared";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";

export type DeleteButtonProps = {
  itemId: string;
  projectId: string;
  isTableAction?: boolean;
  scope?: ProjectScope;
  invalidateFunc?: () => void;
  redirectUrl?: string;
  deleteConfirmation?: string;
  icon?: boolean;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  title?: string;
  className?: string;
  // forwarded explicitly because the base component does not spread unknown
  // props onto the rendered button
  "aria-label"?: string;
};

type BaseDeleteButtonProps = Omit<DeleteButtonProps, "itemId"> & {
  variant?: ButtonProps["variant"];
  scope: NonNullable<DeleteButtonProps["scope"]>;
  invalidateFunc: NonNullable<DeleteButtonProps["invalidateFunc"]>;
  captureDeleteOpen: (
    capture: ReturnType<typeof usePostHogClientCapture>,
    isTableAction: boolean,
  ) => void;
  captureDeleteSuccess: (
    capture: ReturnType<typeof usePostHogClientCapture>,
    isTableAction: boolean,
  ) => void;
  entityToDeleteName: string;
  customDeletePrompt?: string;
  executeDeleteMutation: (onSuccess: () => void) => Promise<void>;
  isDeleteMutationLoading: boolean;
  error?: string;
  onAfterDismiss?: () => void;
};

export function DeleteButton({
  variant,
  projectId,
  isTableAction = false,
  scope,
  invalidateFunc,
  redirectUrl,
  deleteConfirmation,
  icon = false,
  title,
  className,
  size,
  captureDeleteOpen,
  captureDeleteSuccess,
  entityToDeleteName,
  executeDeleteMutation,
  isDeleteMutationLoading,
  customDeletePrompt,
  error,
  onAfterDismiss,
  "aria-label": ariaLabel,
}: BaseDeleteButtonProps) {
  const [isDeleted, setIsDeleted] = useState(false);
  const router = useRouter();
  const capture = usePostHogClientCapture();

  const hasAccess = useHasProjectAccess({ projectId, scope: scope });

  const onDeleteSuccess = useMemo(() => {
    return () => {
      setIsDeleted(true);
      captureDeleteSuccess(capture, isTableAction);
      !isTableAction && redirectUrl
        ? router.push(redirectUrl)
        : invalidateFunc();
    };
  }, [
    isTableAction,
    redirectUrl,
    invalidateFunc,
    router,
    captureDeleteSuccess,
    capture,
  ]);

  return (
    <ConfirmationDialogController
      title={`Delete ${entityToDeleteName}?`}
      text={
        customDeletePrompt ??
        `This action cannot be undone. It removes all the data associated with this ${entityToDeleteName}. If this is the project default, it will be deleted for all users.`
      }
      confirmationText={deleteConfirmation}
      confirmLabel={`Delete ${entityToDeleteName}`}
      variant="destructive"
      loading={isDeleteMutationLoading || isDeleted}
      error={error}
      onAfterDismiss={onAfterDismiss}
      onConfirm={() => executeDeleteMutation(onDeleteSuccess)}
    >
      {({ openDialog }) =>
        icon ? (
          <IconOnlyButton
            icon={<TrashIcon size="base" color="default" />}
            label={title ?? "Delete"}
            aria-label={ariaLabel ?? "delete"}
            disabledReason={
              hasAccess
                ? undefined
                : `You don't have permission to delete this ${entityToDeleteName}.`
            }
            variant={variant ?? "outline"}
            size={size ?? "icon"}
            className={className}
            onClick={(event) => {
              event.stopPropagation();
              captureDeleteOpen(capture, isTableAction);
              openDialog();
            }}
          />
        ) : (
          <Button
            variant={variant ?? "ghost"}
            size={size ?? "default"}
            title={title}
            aria-label={ariaLabel}
            className={className}
            disabled={!hasAccess}
            onClick={(event) => {
              event.stopPropagation();
              captureDeleteOpen(capture, isTableAction);
              openDialog();
            }}
          >
            {hasAccess ? (
              <TrashIcon size="base" color="default" __rawClassName="mr-2" />
            ) : (
              <LockIcon size="base" color="default" __rawClassName="mr-2" />
            )}
            Delete
          </Button>
        )
      }
    </ConfirmationDialogController>
  );
}

export function DeleteEvalConfigButton(
  props: Pick<
    DeleteButtonProps,
    | "itemId"
    | "projectId"
    | "isTableAction"
    | "redirectUrl"
    | "deleteConfirmation"
    | "icon"
    | "variant"
    | "size"
    | "title"
    | "aria-label"
  >,
) {
  const utils = api.useUtils();
  const { itemId, projectId } = props;

  const evaluatorMutation = api.evals.deleteEvalJob.useMutation({
    onSuccess: () => {
      utils.evals.invalidate();
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "evals");
    },
  });

  const executeDeleteMutation = async (onSuccess: () => void) => {
    try {
      await evaluatorMutation.mutateAsync({
        evalConfigId: itemId,
        projectId,
      });
      onSuccess();
    } catch (error) {
      return Promise.reject(error);
    }
  };

  return (
    <DeleteButton
      {...props}
      scope="evaluationRule:CUD"
      invalidateFunc={() => utils.evals.invalidate()}
      captureDeleteOpen={(capture, isTableAction) =>
        capture("eval_config:delete_form_open", {
          source: isTableAction ? "table-single-row" : "eval config detail",
        })
      }
      captureDeleteSuccess={(capture, isTableAction) =>
        capture("eval_config:delete_evaluator_button_click", {
          source: isTableAction ? "table-single-row" : "eval config detail",
        })
      }
      customDeletePrompt="This action cannot be undone and removes all logs associated with this running evaluator. Scores produced by this evaluator will not be deleted."
      entityToDeleteName="running evaluator"
      customDeletePrompt="This will delete the evaluator configuration. Associated scores will remain but become orphaned."
      executeDeleteMutation={executeDeleteMutation}
      isDeleteMutationLoading={evaluatorMutation.isPending}
      error={
        evaluatorMutation.error
          ? formatActionError(
              evaluatorMutation.error,
              "Couldn't delete running evaluator. Try again.",
            )
          : undefined
      }
      onAfterDismiss={evaluatorMutation.reset}
    />
  );
}

export function DeleteEvaluationModelButton(
  props: Pick<DeleteButtonProps, "projectId" | "scope">,
) {
  const utils = api.useUtils();
  const { projectId, scope = "evalDefaultModel:CUD" } = props;

  const deleteDefaultModelMutation =
    api.defaultLlmModel.deleteDefaultModel.useMutation({
      onSuccess: () => {
        utils.defaultLlmModel.fetchDefaultModel.invalidate({ projectId });
      },
      onError: (error) => {
        reportTrpcErrorWithoutToast(error, "evals");
      },
    });

  const executeDeleteMutation = async (onSuccess: () => void) => {
    try {
      await deleteDefaultModelMutation.mutateAsync({
        projectId,
      });
    } catch (error) {
      return Promise.reject(error);
    }
    onSuccess();
  };

  return (
    <DeleteButton
      {...props}
      variant="outline"
      scope={scope}
      invalidateFunc={() => utils.defaultLlmModel.invalidate()}
      captureDeleteOpen={(capture, isTableAction) =>
        capture("eval_config:delete_form_open", {
          source: isTableAction ? "table-single-row" : "evaluator",
        })
      }
      captureDeleteSuccess={(capture, isTableAction) =>
        capture("eval_config:delete_evaluator_button_click", {
          source: isTableAction ? "table-single-row" : "evaluator",
        })
      }
      entityToDeleteName="default evaluation model"
      customDeletePrompt="Deleting this model might cause running evaluators to fail. Please make sure you have no running evaluators relying on this model."
      deleteConfirmation="delete"
      executeDeleteMutation={executeDeleteMutation}
      isDeleteMutationLoading={deleteDefaultModelMutation.isPending}
      error={
        deleteDefaultModelMutation.error
          ? formatActionError(
              deleteDefaultModelMutation.error,
              "Couldn't delete default evaluation model. Try again.",
            )
          : undefined
      }
      onAfterDismiss={deleteDefaultModelMutation.reset}
    />
  );
}
