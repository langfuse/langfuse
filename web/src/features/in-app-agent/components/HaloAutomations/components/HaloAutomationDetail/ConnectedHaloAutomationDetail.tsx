import { useMemo } from "react";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { ErrorPage } from "@/src/components/ErrorPage";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { HaloAutomationsPage } from "../../HaloAutomationsPage";
import { useHaloAutomationDetail } from "../../hooks/useHaloAutomationDetail";
import { useHaloAutomationHistory } from "../../hooks/useHaloAutomationHistory";
import { ConnectedHaloTranscript } from "../HaloRunHistory/components/HaloTranscript/ConnectedHaloTranscript";
import {
  getHaloAutomationStatus,
  HaloAutomationDetail,
} from "./HaloAutomationDetail";
import { HaloAutomationDetailActions } from "./HaloAutomationDetailActions";

export function ConnectedHaloAutomationDetail({
  projectId,
  automationId,
  overviewHref,
  haloBreadcrumbHref,
}: {
  projectId: string;
  automationId: string;
  overviewHref: string;
  haloBreadcrumbHref: string;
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
    return (
      <HaloAutomationsPage
        title="Halo automation"
        haloBreadcrumbHref={haloBreadcrumbHref}
        overviewHref={overviewHref}
        nestedBreadcrumbName="Details"
        showBackToOverview
        layout="fixed"
      >
        <p role="status" className="text-muted-foreground p-6 text-sm">
          Loading automation…
        </p>
      </HaloAutomationsPage>
    );
  }
  if (detail.isError) {
    return (
      <HaloAutomationsPage
        title="Halo automation"
        haloBreadcrumbHref={haloBreadcrumbHref}
        overviewHref={overviewHref}
        nestedBreadcrumbName="Details"
        showBackToOverview
        layout="fixed"
      >
        <ErrorPage
          title="Automation unavailable"
          message="This automation could not be loaded."
        />
      </HaloAutomationsPage>
    );
  }

  const automation = detail.data;
  const isDeleted = Boolean(automation.deletedAt);
  const isPaused = Boolean(automation.pausedAt);
  const canEdit = canManage && automation.isOwner && !isDeleted;

  return (
    <ConfirmationDialogController
      title="Run Halo automation now?"
      text="This queues a manual run without changing the schedule. Check run history for the outcome."
      confirmLabel="Run now"
      variant="default"
      error={runNow.error?.message}
      onAfterDismiss={runNow.reset}
      onConfirm={async () => {
        await runNow.mutateAsync({
          projectId,
          automationId: automation.id,
          action: "runNow",
        });
      }}
    >
      {({ openDialog: openRunNowDialog }) => (
        <HaloAutomationsPage
          title={automation.name}
          haloBreadcrumbHref={haloBreadcrumbHref}
          overviewHref={overviewHref}
          nestedBreadcrumbName={automation.name}
          showBackToOverview
          titleBadges={<Badge {...getHaloAutomationStatus(automation)} />}
          actionButtonsRight={
            canEdit ? (
              <HaloAutomationDetailActions
                isPaused={isPaused}
                pauseToggle={{
                  isPending: pauseToggle.isPending,
                  onToggle: () => {
                    pauseToggle.mutate({
                      projectId,
                      automationId: automation.id,
                      action: isPaused ? "resume" : "pause",
                    });
                  },
                }}
                onRunNow={() => {
                  openRunNowDialog();
                }}
              />
            ) : undefined
          }
          layout="fixed"
        >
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
                pauseToggleError={pauseToggle.error?.message}
                history={{
                  data: historyData,
                  onViewTranscript: openTranscript,
                }}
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
        </HaloAutomationsPage>
      )}
    </ConfirmationDialogController>
  );
}
