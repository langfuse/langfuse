import { useEffect, useMemo, useRef, useState } from "react";

import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import {
  api,
  getTrpcErrorCode,
  reportNonTrpcError,
  reportTrpcError,
} from "@/src/utils/api";

const DEFAULT_LABELS_ERROR = "Couldn't update prompt labels. Try again.";

const GENERIC_FORBIDDEN_MESSAGES = new Set([
  "Forbidden, user does not have access to this resource or action",
  "User does not have access to this resource or action",
]);

function formatSetLabelsError(error: unknown): string {
  if (
    getTrpcErrorCode(error) === "FORBIDDEN" &&
    error instanceof Error &&
    GENERIC_FORBIDDEN_MESSAGES.has(error.message.trim())
  ) {
    return "You don't have permission to update prompt labels.";
  }

  return formatActionError(error, DEFAULT_LABELS_ERROR);
}

export function usePromptVersionLabels({
  projectId,
  promptId,
  isOpen,
  onSaved,
}: {
  projectId: string | undefined;
  promptId: string;
  isOpen: boolean;
  onSaved: () => void;
}) {
  const utils = api.useUtils();
  const capture = usePostHogClientCapture();
  const hasAccess = useHasProjectAccess({ projectId, scope: "prompts:CUD" });
  const hasProtectedLabelAccess = useHasProjectAccess({
    projectId,
    scope: "promptProtectedLabels:CUD",
  });

  const popoverSessionRef = useRef(0);
  const pendingSessionRef = useRef(0);
  const [errorState, setErrorState] = useState<{
    promptId: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      popoverSessionRef.current += 1;
    };
  }, []);

  const usedLabelsInProject = api.prompts.allLabels.useQuery(
    { projectId: projectId as string },
    {
      enabled: Boolean(projectId) && hasAccess && isOpen,
      meta: { silentAllErrors: true },
    },
  );

  const protectedLabelsQuery = api.prompts.getProtectedLabels.useQuery(
    { projectId: projectId as string },
    {
      enabled:
        Boolean(projectId) && hasAccess && !hasProtectedLabelAccess && isOpen,
      meta: { silentAllErrors: true },
    },
  );

  const protectedLabelSet = useMemo(
    () => new Set(protectedLabelsQuery.data ?? []),
    [protectedLabelsQuery.data],
  );

  const mutatePromptVersionLabels = api.prompts.setLabels.useMutation({
    onSuccess: () => {
      utils.prompts.invalidate();
    },
    onError: (error) => {
      const isInlineVisible =
        pendingSessionRef.current === popoverSessionRef.current;
      if (isInlineVisible) {
        setErrorState({
          promptId,
          message: formatSetLabelsError(error),
        });
      }
      reportTrpcError(error, "prompts", { showToast: !isInlineVisible });
    },
  });

  const clearError = () => {
    setErrorState(null);
  };

  const handlePopoverDismiss = () => {
    popoverSessionRef.current += 1;
    setErrorState(null);
  };

  const saveLabels = async (labels: string[]) => {
    if (!projectId) {
      setErrorState({
        promptId,
        message:
          "Couldn't identify this project. Reload the page and try again.",
      });
      return;
    }

    const requestSession = popoverSessionRef.current;
    pendingSessionRef.current = requestSession;
    setErrorState(null);

    try {
      await mutatePromptVersionLabels.mutateAsync({
        projectId,
        promptId,
        labels,
      });

      capture("prompt_detail:apply_labels", { labels });
      if (popoverSessionRef.current === requestSession) {
        onSaved();
      }
    } catch (error) {
      reportNonTrpcError(error, "prompts");
    }
  };

  const submitError =
    errorState?.promptId === promptId ? errorState.message : null;

  return {
    hasAccess,
    hasProtectedLabelAccess,
    usedLabels: usedLabelsInProject.data ?? [],
    protectedLabelSet,
    isLoadingProtectedLabels:
      hasAccess && !hasProtectedLabelAccess && protectedLabelsQuery.isLoading,
    isPending: mutatePromptVersionLabels.isPending,
    submitError,
    clearError,
    handlePopoverDismiss,
    saveLabels,
  };
}
