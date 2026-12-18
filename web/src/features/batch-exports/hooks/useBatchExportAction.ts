import { TRPCClientError } from "@trpc/client";
import {
  type BatchExportFileFormat,
  type BatchExportTableName,
  type OrderByState,
} from "@langfuse/shared";
import { useEffect, useRef, useState } from "react";

import { useBatchExportDisabledReason } from "@/src/features/batch-exports/useBatchExportDisabledReason";
import { showErrorToast } from "@/src/features/notifications/showErrorToast";
import { showSuccessToast } from "@/src/features/notifications/showSuccessToast";
import { api, reportTrpcErrorWithoutToast } from "@/src/utils/api";
import { classifyTrpcToastError } from "@/src/utils/trpcErrorClassification";
import { formatTrpcZodValidationDescription } from "@/src/utils/trpcValidationError";

const EXPORT_CONFIRMATION_DURATION_MS = 6_000;

const GENERIC_EXPORT_ERROR: FormattedBatchExportError = {
  message: "Couldn't start export",
  isConflict: false,
};

export type BatchExportFeedbackState =
  | { kind: "idle" }
  | { kind: "pending" }
  | { kind: "queued"; exportsHref: string }
  | { kind: "error"; message: string; exportsHref?: string };

type FormattedBatchExportError = {
  message: string;
  isConflict: boolean;
};

type UseBatchExportActionParams = {
  projectId: string;
  tableName: BatchExportTableName;
  orderByState: OrderByState;
  filterState: any;
  searchQuery?: any;
  searchType?: any;
  disabledReason?: string;
};

const getExportsHref = (projectId: string) =>
  `/project/${projectId}/settings/exports`;

const getErrorToastDescription = (
  formatted: FormattedBatchExportError,
): string => {
  if (formatted.isConflict) {
    return "Wait for it to finish or cancel it under Settings > Exports.";
  }
  if (formatted.message === GENERIC_EXPORT_ERROR.message) {
    return "Please try again.";
  }
  return formatted.message;
};

function formatBatchExportError(error: unknown): FormattedBatchExportError {
  if (!(error instanceof TRPCClientError)) {
    return GENERIC_EXPORT_ERROR;
  }

  const code =
    typeof error.data?.code === "string" ? error.data.code : undefined;
  const httpStatus =
    typeof error.data?.httpStatus === "number"
      ? error.data.httpStatus
      : undefined;

  if (code === "CONFLICT" || httpStatus === 409) {
    return {
      message: "An export is already running",
      isConflict: true,
    };
  }

  if (code === "FORBIDDEN" || httpStatus === 403) {
    const message = error.message.trim();
    const hasSpecificMessage =
      message.length > 0 &&
      !/^forbidden$/i.test(message) &&
      !/user does not have access/i.test(message);

    return {
      message: hasSpecificMessage
        ? message
        : "You don't have permission to export",
      isConflict: false,
    };
  }

  if (code === "BAD_REQUEST" || httpStatus === 400) {
    const validationMessage = formatTrpcZodValidationDescription(error);
    if (validationMessage) {
      return {
        message: validationMessage.replace(/\n+/g, "; "),
        isConflict: false,
      };
    }

    const message = error.message.trim();
    const hasSpecificMessage =
      message.length > 0 &&
      !/^bad request$/i.test(message) &&
      !message.startsWith("[");

    return {
      message: hasSpecificMessage ? message : GENERIC_EXPORT_ERROR.message,
      isConflict: false,
    };
  }

  return GENERIC_EXPORT_ERROR;
}

export function useBatchExportAction(params: UseBatchExportActionParams) {
  const disabledReason =
    useBatchExportDisabledReason() ?? params.disabledReason;
  const rowLimits = api.batchExport.rowLimits.useQuery(
    { projectId: params.projectId },
    {
      enabled: !disabledReason,
      staleTime: Infinity,
      meta: { silentAllErrors: true },
    },
  );
  const [pickedRowLimit, setPickedRowLimit] = useState<number>();
  const [feedback, setFeedback] = useState<BatchExportFeedbackState>({
    kind: "idle",
  });
  const feedbackKindRef = useRef<BatchExportFeedbackState["kind"]>("idle");
  const isMountedRef = useRef(true);
  const isResetPausedRef = useRef(false);
  const resetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const updateFeedback = (next: BatchExportFeedbackState) => {
    feedbackKindRef.current = next.kind;
    setFeedback(next);
  };

  const clearResetTimer = () => {
    if (resetTimeoutRef.current !== null) {
      clearTimeout(resetTimeoutRef.current);
      resetTimeoutRef.current = null;
    }
  };

  const scheduleResetTimer = () => {
    clearResetTimer();
    resetTimeoutRef.current = setTimeout(() => {
      resetTimeoutRef.current = null;
      updateFeedback({ kind: "idle" });
    }, EXPORT_CONFIRMATION_DURATION_MS);
  };

  const pauseResetTimer = () => {
    isResetPausedRef.current = true;
    clearResetTimer();
  };

  const resumeResetTimer = () => {
    isResetPausedRef.current = false;
    if (feedbackKindRef.current === "queued") {
      scheduleResetTimer();
    }
  };

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearResetTimer();
    };
  }, []);

  const rowLimit = pickedRowLimit ?? rowLimits.data?.defaultRowLimit;

  const createExport = api.batchExport.create.useMutation({
    onSuccess: (_data, variables) => {
      const exportsHref = getExportsHref(variables.projectId);

      if (!isMountedRef.current) {
        // oxlint-disable-next-line typescript/no-deprecated -- Unmounted fallback for queued export with destination link.
        showSuccessToast({
          operation: "export.queue",
          title: "Export queued",
          description: "You will receive an email when the export is ready.",
          duration: 10_000,
          link: {
            href: exportsHref,
            text: "View exports",
          },
        });
        return;
      }

      updateFeedback({ kind: "queued", exportsHref });
      if (!isResetPausedRef.current) {
        scheduleResetTimer();
      }
    },
    onError: (error, variables) => {
      const formatted = formatBatchExportError(error);

      if (!formatted.isConflict) {
        reportTrpcErrorWithoutToast(error, "batch-exports");
      }

      if (!isMountedRef.current) {
        const title = formatted.isConflict
          ? "An export is already running"
          : "Couldn't start export";

        showErrorToast(
          title,
          getErrorToastDescription(formatted),
          classifyTrpcToastError(error, "batchExport.create"),
          formatted.isConflict ? "WARNING" : "ERROR",
        );
        return;
      }

      clearResetTimer();
      updateFeedback({
        kind: "error",
        message: formatted.message,
        exportsHref: formatted.isConflict
          ? getExportsHref(variables.projectId)
          : undefined,
      });
    },
  });

  const startExport = (format: BatchExportFileFormat) => {
    if (createExport.isPending) return;

    isResetPausedRef.current = false;
    clearResetTimer();
    updateFeedback({ kind: "pending" });
    createExport.mutate({
      projectId: params.projectId,
      name: `${new Date().toISOString()} - ${params.tableName} as ${format}`,
      format,
      query: {
        tableName: params.tableName,
        filter: params.filterState,
        searchQuery: params.searchQuery || undefined,
        searchType: params.searchType || undefined,
        orderBy: params.orderByState,
        rowLimit,
      },
    });
  };

  const dismissFeedback = () => {
    isResetPausedRef.current = false;
    clearResetTimer();
    updateFeedback({ kind: "idle" });
  };

  return {
    disabledReason,
    rowLimitsPending: rowLimits.isPending,
    rowLimitOptions: rowLimits.data?.options,
    selectedRowLimit: rowLimit,
    onSelectRowLimit: setPickedRowLimit,
    feedback,
    onExport: startExport,
    onDismissFeedback: dismissFeedback,
    onPauseReset: pauseResetTimer,
    onResumeReset: resumeResetTimer,
  };
}
