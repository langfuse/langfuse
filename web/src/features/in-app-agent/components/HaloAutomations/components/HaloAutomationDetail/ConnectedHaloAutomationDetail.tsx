import { useMemo } from "react";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { ErrorPage } from "@/src/components/ErrorPage";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { useHaloAutomationDetail } from "../../hooks/useHaloAutomationDetail";
import { useHaloAutomationHistory } from "../../hooks/useHaloAutomationHistory";
import { ConnectedHaloTranscript } from "../HaloRunHistory/components/HaloTranscript/ConnectedHaloTranscript";
import { HaloAutomationDetail } from "./HaloAutomationDetail";

export function ConnectedHaloAutomationDetail({
  projectId,
  automationId,
}: {
  projectId: string;
  automationId: string;
}) {
  const utils = api.useUtils();
  const canManage = useHasProjectAccess({
    projectId,
    scope: "haloAutomations:CUD",
  });
  const save = api.inAppAgent.automations.save.useMutation({
    onSuccess: () => utils.inAppAgent.automations.invalidate(),
  });
  const pauseToggle = api.inAppAgent.automations.lifecycle.useMutation({
    onSuccess: () => utils.inAppAgent.automations.invalidate(),
  });
  const runNow = api.inAppAgent.automations.lifecycle.useMutation({
    onSuccess: () => utils.inAppAgent.automations.invalidate(),
  });
  const detail = useHaloAutomationDetail({ projectId, automationId });
  const history = useHaloAutomationHistory(
    { projectId, automationId },
    detail.data?.isOwner === true,
  );
  const historyData = useMemo(() => {
    if (history.error) {
      return { status: "error", error: history.error.message } as const;
    }
    if (!history.data) {
      return { status: "loading" } as const;
    }
    return {
      status: "success",
      data: history.data.pages.flatMap((page) => page.runs),
    } as const;
  }, [history.data, history.error]);

  if (detail.isPending) {
    return <p role="status">Loading automation…</p>;
  }
  if (detail.isError) {
    return (
      <ErrorPage
        title="Automation unavailable"
        message="This automation could not be loaded."
      />
    );
  }

  const automation = detail.data;
  return (
    <DialogController<string>
      renderDialog={({ state: runId, isOpen }) => (
        <ConnectedHaloTranscript
          projectId={projectId}
          automationId={automationId}
          runId={runId}
          isOpen={isOpen}
        />
      )}
    >
      {({ openDialog: openTranscript }) => (
        <HaloAutomationDetail
          automation={automation}
          canManage={canManage}
          save={{
            error: save.error?.message,
            isSaving: save.isPending,
            onSubmit: (config) => {
              save.mutate({
                ...config,
                projectId,
                automationId: automation.id,
              });
            },
          }}
          pauseToggle={{
            error: pauseToggle.error?.message,
            isPending: pauseToggle.isPending,
            onToggle: () => {
              pauseToggle.mutate({
                projectId,
                automationId: automation.id,
                action: automation.pausedAt ? "resume" : "pause",
              });
            },
          }}
          runNow={{
            error: runNow.error?.message,
            reset: runNow.reset,
            confirm: async () => {
              await runNow.mutateAsync({
                projectId,
                automationId,
                action: "runNow",
              });
            },
          }}
          history={{ data: historyData, onViewTranscript: openTranscript }}
          loadMoreHistory={
            history.hasNextPage
              ? {
                  loading: history.isFetchingNextPage,
                  onClick: async () => {
                    await history.fetchNextPage();
                  },
                }
              : undefined
          }
        />
      )}
    </DialogController>
  );
}
