import { useEffect, useMemo, useRef, useState } from "react";

import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api, reportNonTrpcError, reportTrpcError } from "@/src/utils/api";

const DEFAULT_LABELS_ERROR = "Couldn't update prompt labels. Try again.";
const FORBIDDEN_LABELS_ERROR =
  "You don't have permission to update prompt labels.";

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

  const isProtectedLabelsEnabled =
    Boolean(projectId) && hasAccess && !hasProtectedLabelAccess && isOpen;

  const protectedLabelsQuery = api.prompts.getProtectedLabels.useQuery(
    { projectId: projectId as string },
    {
      enabled: isProtectedLabelsEnabled,
      meta: { silentAllErrors: true },
    },
  );

  const protectedLabelSet = useMemo(
    () => new Set(protectedLabelsQuery.data ?? []),
    [protectedLabelsQuery.data],
  );

  const isLoadingProtectedLabels =
    isProtectedLabelsEnabled && protectedLabelsQuery.isPending;

  const protectedLabelsError =
    isProtectedLabelsEnabled && Boolean(protectedLabelsQuery.isError)
      ? "Couldn't load protected labels. Reopen this menu to try again."
      : null;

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
          message: formatActionError(error, DEFAULT_LABELS_ERROR, {
            forbiddenMessage: FORBIDDEN_LABELS_ERROR,
          }),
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
    isLoadingProtectedLabels,
    protectedLabelsError,
    isPending: mutatePromptVersionLabels.isPending,
    submitError,
    clearError,
    handlePopoverDismiss,
    saveLabels,
  };
}
