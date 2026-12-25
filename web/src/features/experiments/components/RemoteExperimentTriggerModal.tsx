/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import React from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { RotateCw } from "@langfuse/icons";
import { Button } from "@/src/components/ui/button";
import {
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/src/components/ui/form";
import { CodeMirrorEditor } from "@/src/components/editor/CodeMirrorEditor";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { getFormattedPayload } from "@/src/features/experiments/utils/format";
import { useRemoteExperimentTrigger } from "@/src/features/experiments/hooks/useRemoteExperimentTrigger";
import { type Prisma } from "@langfuse/shared";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";

const RemoteExperimentTriggerSchema = z.object({
  payload: z.string(),
});

type RemoteExperimentTriggerForm = z.infer<
  typeof RemoteExperimentTriggerSchema
>;

export const RemoteExperimentTriggerModal = ({
  projectId,
  datasetId,
  remoteExperimentConfig,
  setShowTriggerModal,
  onSuccess,
}: {
  projectId: string;
  datasetId: string;
  remoteExperimentConfig: {
    url: string;
    payload?: Prisma.JsonValue;
  };
  setShowTriggerModal: (show: boolean) => void;
  onSuccess?: () => void;
}) => {
  const { datasetName, feedback, isPending, trigger, clearFeedback } =
    useRemoteExperimentTrigger({
      projectId,
      datasetId,
      onSuccess,
    });

  const form = useForm<RemoteExperimentTriggerForm>({
    resolver: zodResolver(RemoteExperimentTriggerSchema),
    defaultValues: {
      payload: getFormattedPayload(remoteExperimentConfig.payload),
    },
  });

  const onSubmit = (data: RemoteExperimentTriggerForm) => {
    if (data.payload.trim()) {
      try {
        JSON.parse(data.payload);
      } catch {
        form.setError("payload", {
          message: "Invalid JSON format",
        });
        return;
      }
    }

    trigger(data.payload);
  };

  return (
    <>
      <DialogHeader>
        <Button
          variant="ghost"
          onClick={() => setShowTriggerModal(false)}
          disabled={isPending}
          className="inline-block self-start"
        >
          ← Back
        </Button>
        <DialogTitle>Run remote dataset run</DialogTitle>
        <DialogDescription>
          This action will send the following information to{" "}
          <strong>{remoteExperimentConfig.url}</strong>.
        </DialogDescription>
      </DialogHeader>

      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(onSubmit)}
          className="flex flex-col gap-4"
        >
          <DialogBody>
            <div className="flex flex-col gap-4">
              {feedback.kind === "error" ? (
                <Banner
                  variant="error"
                  role="alert"
                  actions={[
                    {
                      text: "Retry",
                      icon: RotateCw,
                      onClick: form.handleSubmit(onSubmit),
                      isLoading: isPending,
                    },
                  ]}
                >
                  {feedback.message}
                </Banner>
              ) : null}
              {feedback.kind === "disabled" ? (
                <Banner variant="warning" role="alert">
                  {feedback.message}
                </Banner>
              ) : null}
              {feedback.kind === "started" ? (
                <Banner variant="info" role="status">
                  Remote experiment started. Results may take a few minutes to
                  appear.
                </Banner>
              ) : null}
              <FormField
                control={form.control}
                name="payload"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Config</FormLabel>
                    <FormDescription>
                      Confirm the config you want to send to the remote dataset
                      run URL
                      {datasetName ? (
                        <>
                          {" "}
                          along with the <strong>{datasetName}</strong> dataset
                          information
                        </>
                      ) : null}
                      .
                    </FormDescription>
                    <FormControl>
                      <CodeMirrorEditor
                        value={field.value}
                        onChange={(value) => {
                          if (feedback.kind !== "idle") {
                            clearFeedback();
                          }
                          field.onChange(value);
                        }}
                        onBlur={field.onBlur}
                        editable
                        mode="json"
                        minHeight={200}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
          </DialogBody>

          <DialogFooter>
            <div className="flex w-full justify-between">
              {feedback.kind === "started" ? (
                <div className="flex w-full justify-end">
                  <Button
                    type="button"
                    onClick={() => setShowTriggerModal(false)}
                  >
                    Done
                  </Button>
                </div>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setShowTriggerModal(false)}
                    disabled={isPending}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" disabled={isPending}>
                    {isPending ? (
                      <div className="mr-2">
                        <Spinner size="sm" />
                      </div>
                    ) : null}
                    Run
                  </Button>
                </>
              )}
            </div>
          </DialogFooter>
        </form>
      </Form>
    </>
  );
};
