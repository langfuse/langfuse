import { TRPCClientError } from "@trpc/client";
import { useEffect, useRef, useState } from "react";

import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import { formatTrpcZodValidationDescription } from "@/src/utils/trpcValidationError";

const GENERIC_REMOTE_EXPERIMENT_ERROR = "Couldn't trigger remote experiment";

const DISABLED_REMOTE_TRIGGER_MESSAGE =
  "Remote trigger is disabled. Enable it in webhook settings to run remote experiments.";

type RemoteExperimentTriggerFeedback =
  | { kind: "idle" }
  | { kind: "started" }
  | { kind: "disabled"; message: string }
  | { kind: "error"; message: string };

const HTTP_STATUS_ERROR_PATTERN = /^Remote server returned error \((\d+)\)$/i;

const GENERIC_TRPC_TITLES =
  /^(bad request|forbidden|not found|precondition failed|internal server error)$/i;

function formatWebhookError(rawError: string | undefined): string {
  const trimmed = rawError?.trim();
  if (!trimmed) {
    return GENERIC_REMOTE_EXPERIMENT_ERROR;
  }

  const statusMatch = HTTP_STATUS_ERROR_PATTERN.exec(trimmed);
  if (statusMatch) {
    return `Your webhook returned ${statusMatch[1]}`;
  }

  if (trimmed === "Request timed out") {
    return "Your webhook timed out";
  }

  if (trimmed === "Failed to connect to remote server") {
    return "Couldn't reach your webhook";
  }

  return trimmed.replace(/!+$/, "");
}

function formatTrpcError(error: unknown): string {
  if (!(error instanceof TRPCClientError)) {
    return GENERIC_REMOTE_EXPERIMENT_ERROR;
  }

  const code =
    typeof error.data?.code === "string" ? error.data.code : undefined;
  const httpStatus =
    typeof error.data?.httpStatus === "number"
      ? error.data.httpStatus
      : undefined;

  if (code === "FORBIDDEN" || httpStatus === 403) {
    const message = error.message.trim();
    const hasSpecificMessage =
      message.length > 0 &&
      !GENERIC_TRPC_TITLES.test(message) &&
      !/user does not have access/i.test(message);

    return hasSpecificMessage
      ? message.replace(/!+$/, "")
      : "You don't have permission to run remote experiments";
  }

  if (code === "NOT_FOUND" || httpStatus === 404) {
    return "Dataset not found";
  }

  if (code === "BAD_REQUEST" || httpStatus === 400) {
    const validationMessage = formatTrpcZodValidationDescription(error);
    if (validationMessage) {
      return validationMessage.replace(/\n+/g, "; ");
    }

    const message = error.message.trim();
    const hasSpecificMessage =
      message.length > 0 &&
      !GENERIC_TRPC_TITLES.test(message) &&
      !message.startsWith("[");

    return hasSpecificMessage
      ? message.replace(/!+$/, "")
      : GENERIC_REMOTE_EXPERIMENT_ERROR;
  }

  return GENERIC_REMOTE_EXPERIMENT_ERROR;
}

type UseRemoteExperimentTriggerParams = {
  projectId: string;
  datasetId: string;
  onSuccess?: () => void;
};

export function useRemoteExperimentTrigger({
  projectId,
  datasetId,
  onSuccess,
}: UseRemoteExperimentTriggerParams) {
  const [feedback, setFeedback] = useState<RemoteExperimentTriggerFeedback>({
    kind: "idle",
  });
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const dataset = api.datasets.byId.useQuery(
    {
      projectId,
      datasetId,
    },
    {
      meta: { silentAllErrors: true },
    },
  );

  const mutation = api.datasets.triggerRemoteExperiment.useMutation({
    onSuccess: (data) => {
      if (data.success && data.skipped) {
        if (!isMountedRef.current) {
          showErrorToast(
            "Remote trigger is disabled",
            DISABLED_REMOTE_TRIGGER_MESSAGE,
            {
              operation: "remote_experiment.trigger",
              errorOrigin: "backend",
              errorCategory: "product_state",
            },
            "WARNING",
          );
          return;
        }
        setFeedback({
          kind: "disabled",
          message: DISABLED_REMOTE_TRIGGER_MESSAGE,
        });
        return;
      }

      if (!data.success) {
        const message = formatWebhookError(data.error);
        if (!isMountedRef.current) {
          showErrorToast(GENERIC_REMOTE_EXPERIMENT_ERROR, message, {
            operation: "remote_experiment.trigger",
            errorOrigin: "backend",
            errorCategory: "internal",
          });
          return;
        }
        setFeedback({
          kind: "error",
          message,
        });
        return;
      }

      if (onSuccess) {
        if (isMountedRef.current) {
          setFeedback({ kind: "idle" });
        }
        onSuccess();
        return;
      }

      if (isMountedRef.current) {
        setFeedback({ kind: "started" });
      }
    },
    onError: (error) => {
      reportTrpcErrorWithoutToast(error, "experiments");
      const message = formatTrpcError(error);
      if (!isMountedRef.current) {
        showErrorToast(GENERIC_REMOTE_EXPERIMENT_ERROR, message, {
          operation: "remote_experiment.trigger",
          errorOrigin: "backend",
          errorCategory: "internal",
        });
        return;
      }
      setFeedback({
        kind: "error",
        message,
      });
    },
  });

  const trigger = (payload: string) => {
    if (mutation.isPending || feedback.kind === "started") return;
    setFeedback({ kind: "idle" });
    mutation.mutate({
      projectId,
      datasetId,
      payload,
    });
  };

  const clearFeedback = () => {
    setFeedback({ kind: "idle" });
  };

  return {
    datasetName: dataset.data?.name,
    feedback,
    isPending: mutation.isPending,
    trigger,
    clearFeedback,
  };
}
