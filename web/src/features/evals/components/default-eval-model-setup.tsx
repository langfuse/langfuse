/* eslint-disable @repo/no-style-props, @repo/no-abstracted-overlay-trigger, @repo/component-file-structure, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { ModelParameters } from "@/src/components/ModelParameters";
import { CardContent, Card } from "@/src/components/ui/card";
import { useModelParams } from "@/src/features/playground/page/hooks/useModelParams";
import { Button } from "@/src/components/ui/button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { api, reportNonTrpcError, reportTrpcError } from "@/src/utils/api";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { useEvaluationModel } from "@/src/features/evals/hooks/useEvaluationModel";
import { DeleteEvaluationModelButton } from "@/src/components/deleteButton";
import { ManageDefaultEvalModel } from "@/src/features/evals/components/ManageDefaultEvalModel";
import { type RefObject, useEffect, useRef, useState } from "react";
import {
  DialogContent,
  DialogTitle,
  DialogTrigger,
  Dialog,
} from "@/src/components/ui/dialog";
import { getFinalModelParams } from "@/src/utils/getFinalModelParams";
import { Pencil } from "@langfuse/icons";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";

function useDefaultEvalModelSetup({
  projectId,
  onSuccess,
  isInlineVisibleRef,
  surfaceSessionRef,
}: {
  projectId: string;
  onSuccess?: (isCurrentSurface: boolean) => void;
  isInlineVisibleRef?: RefObject<boolean>;
  surfaceSessionRef?: RefObject<number>;
}) {
  const utils = api.useUtils();
  const [formError, setFormError] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const pendingSessionRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const hasWriteAccess = useHasProjectAccess({
    projectId,
    scope: "evalDefaultModel:CUD",
  });

  const {
    modelParams,
    setModelParams,
    updateModelParamValue,
    setModelParamEnabled,
    availableModels,
    providerModelCombinations,
    availableProviders,
  } = useModelParams();

  const { selectedModel, isDefaultModelLoading } = useEvaluationModel(
    projectId,
    setModelParams,
  );

  const { mutateAsync: upsertDefaultModel, isPending: isUpsertLoading } =
    api.defaultLlmModel.upsertDefaultModel.useMutation({
      onSuccess: () => {
        utils.defaultLlmModel.fetchDefaultModel.invalidate({ projectId });
        const isCurrentSurface =
          !isInlineVisibleRef ||
          (isInlineVisibleRef.current &&
            (!surfaceSessionRef ||
              pendingSessionRef.current === surfaceSessionRef.current));
        if (isCurrentSurface) {
          setFormError(null);
        }
        onSuccess?.(isCurrentSurface);
      },
      onError: (error) => {
        const isInlineVisible = isInlineVisibleRef
          ? isInlineVisibleRef.current &&
            (!surfaceSessionRef ||
              pendingSessionRef.current === surfaceSessionRef.current)
          : isMountedRef.current;
        reportTrpcError(error, "evals", { showToast: !isInlineVisible });
        if (isInlineVisible) {
          setFormError(
            formatActionError(
              error,
              "Couldn't save default evaluation model. Try again.",
            ),
          );
        }
      },
    });

  const executeUpsertMutation = async () => {
    setFormError(null);
    if (surfaceSessionRef) {
      pendingSessionRef.current = surfaceSessionRef.current;
    }
    await upsertDefaultModel({
      projectId,
      provider: modelParams.provider.value,
      adapter: modelParams.adapter.value,
      model: modelParams.model.value,
      modelParams: getFinalModelParams(modelParams),
    });
  };

  return {
    availableModels,
    availableProviders,
    executeUpsertMutation,
    formError,
    hasWriteAccess,
    isDefaultModelLoading,
    isUpsertLoading,
    modelParams,
    providerModelCombinations,
    selectedModel,
    setModelParamEnabled,
    setFormError,
    updateModelParamValue,
  };
}

function DefaultEvalModelFields({
  setup,
  errorClassName = "w-full text-center",
}: {
  setup: ReturnType<typeof useDefaultEvalModelSetup>;
  errorClassName?: string;
}) {
  return (
    <>
      <ModelParameters
        customHeader={<p className="leading-none font-bold">LLM connection</p>}
        modelParams={setup.modelParams}
        availableModels={setup.availableModels}
        providerModelCombinations={setup.providerModelCombinations}
        availableProviders={setup.availableProviders}
        updateModelParamValue={setup.updateModelParamValue}
        setModelParamEnabled={setup.setModelParamEnabled}
        formDisabled={!setup.hasWriteAccess}
      />
      <p className="text-muted-foreground text-xs">
        Select a model which supports function calling.
      </p>
      <div className={errorClassName}>
        <FormError message={setup.formError} announce />
      </div>
    </>
  );
}

export function DefaultEvalModelSetup({
  projectId,
  onSuccess,
}: {
  projectId: string;
  onSuccess?: () => void;
}) {
  const [isEditing, setIsEditing] = useState(false);
  const isEditingRef = useRef(false);
  const editSessionRef = useRef(0);

  useEffect(() => {
    isEditingRef.current = isEditing;
    return () => {
      isEditingRef.current = false;
    };
  }, [isEditing]);

  const setup = useDefaultEvalModelSetup({
    projectId,
    isInlineVisibleRef: isEditingRef,
    surfaceSessionRef: editSessionRef,
    onSuccess: (isCurrentSurface) => {
      if (isCurrentSurface) {
        isEditingRef.current = false;
        editSessionRef.current += 1;
        setIsEditing(false);
      }
      onSuccess?.();
    },
  });

  if (setup.isDefaultModelLoading) {
    return <div className="bg-skeleton h-[500px] w-full rounded-md" />;
  }

  return (
    <>
      <Card className="mt-3 flex flex-col gap-6">
        <CardContent>
          <p className="my-2 text-lg font-bold">
            Set up LLM connection to use for evaluations
          </p>
          <ManageDefaultEvalModel
            projectId={projectId}
            variant="color-coded"
            setUpMessage={
              <>
                LLM-as-a-judge evaluations require an LLM connection for
                scoring. You can also specify a custom model for each evaluator.{" "}
                <a
                  href="https://langfuse.com/docs/evaluation/evaluation-methods/llm-as-a-judge#how-llm-as-a-judge-works"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline"
                >
                  Learn more.
                </a>
              </>
            }
            className="text-sm font-normal"
            showEditButton={false}
          />
        </CardContent>
      </Card>

      <div className="mt-2 flex justify-end gap-2">
        {setup.selectedModel && (
          <DeleteEvaluationModelButton
            projectId={projectId}
            scope="evalDefaultModel:CUD"
          />
        )}

        <Dialog
          open={isEditing}
          onOpenChange={(open) => {
            isEditingRef.current = open;
            setIsEditing(open);
            if (!open) {
              editSessionRef.current += 1;
              setup.setFormError(null);
            }
          }}
        >
          <DialogTrigger asChild>
            <Button
              disabled={!setup.hasWriteAccess}
              onClick={() => {
                isEditingRef.current = true;
                setIsEditing(true);
              }}
            >
              <Pencil size="base" __rawClassName="mr-2" />
              {setup.selectedModel ? "Edit" : "Set up"}
            </Button>
          </DialogTrigger>
          <DialogContent className="px-3 py-10">
            <DialogTitle className="sr-only">
              Default evaluation model
            </DialogTitle>
            <div className="flex flex-col gap-2">
              <DefaultEvalModelFields setup={setup} />
              <div className="mt-2 flex justify-end gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    isEditingRef.current = false;
                    editSessionRef.current += 1;
                    setup.setFormError(null);
                    setIsEditing(false);
                  }}
                >
                  Cancel
                </Button>
                {setup.selectedModel ? (
                  <UpdateButton
                    projectId={projectId}
                    isLoading={setup.isUpsertLoading}
                    error={setup.formError ?? undefined}
                    onAfterDismiss={() => setup.setFormError(null)}
                    executeUpsertMutation={setup.executeUpsertMutation}
                  />
                ) : (
                  <Button
                    disabled={
                      !setup.hasWriteAccess || !setup.modelParams.provider.value
                    }
                    onClick={() => {
                      setup.executeUpsertMutation().catch((error) => {
                        reportNonTrpcError(error, "evals");
                      });
                    }}
                  >
                    Save
                  </Button>
                )}
              </div>
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </>
  );
}

export function InlineDefaultEvalModelSetup({
  projectId,
  onSuccess,
}: {
  projectId: string;
  onSuccess?: () => void;
}) {
  const setup = useDefaultEvalModelSetup({
    projectId,
    onSuccess,
  });

  if (setup.isDefaultModelLoading) {
    return <div className="bg-skeleton h-[360px] w-full rounded-md" />;
  }

  return (
    <>
      <div className="space-y-3">
        <DefaultEvalModelFields
          setup={setup}
          errorClassName="w-full text-center text-sm"
        />
      </div>
      <div className="flex w-full justify-end">
        <Button
          loading={setup.isUpsertLoading}
          disabled={!setup.hasWriteAccess || !setup.modelParams.provider.value}
          onClick={() => {
            setup.executeUpsertMutation().catch((error) => {
              reportNonTrpcError(error, "evals");
            });
          }}
        >
          Save and continue
        </Button>
      </div>
    </>
  );
}

function UpdateButton({
  projectId,
  isLoading,
  error,
  onAfterDismiss,
  executeUpsertMutation,
}: {
  projectId: string;
  isLoading: boolean;
  error?: string;
  onAfterDismiss: () => void;
  executeUpsertMutation: () => Promise<void>;
}) {
  const hasWriteAccess = useHasProjectAccess({
    projectId,
    scope: "evalDefaultModel:CUD",
  });

  return (
    <ConfirmationDialogController
      title="Update default model?"
      text="Updating the default model will impact any currently running evaluators that use it. Please confirm that you want to proceed with this change."
      confirmationText="update"
      confirmLabel="Confirm"
      variant="default"
      loading={isLoading}
      error={error}
      onAfterDismiss={onAfterDismiss}
      onConfirm={executeUpsertMutation}
    >
      {({ openDialog }) => (
        <Button
          disabled={!hasWriteAccess}
          onClick={(e) => {
            e.stopPropagation();
            openDialog();
          }}
        >
          Update
        </Button>
      )}
    </ConfirmationDialogController>
  );
}
