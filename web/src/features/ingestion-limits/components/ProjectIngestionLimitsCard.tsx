import { ErrorBanner } from "@/src/components/design-system/ErrorBanner/ErrorBanner";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { api } from "@/src/utils/api";
import { IngestionLimitDialog } from "./presentation/IngestionLimitDialog";
import {
  INTERVAL_LABELS,
  type IngestionLimitInterval,
  type IngestionLimitView,
} from "./presentation/ingestionLimitDisplay";
import { ProjectLimitsView } from "./presentation/ProjectLimitsView";

export function ProjectIngestionLimitsCard({
  projectId,
}: {
  projectId: string;
}) {
  const canEdit = useHasProjectAccess({ projectId, scope: "project:update" });

  const utils = api.useUtils();
  const limitsQuery = api.ingestionLimits.listByProject.useQuery(
    { projectId },
    { meta: { silentAllErrors: true } },
  );
  const upsertMutation = api.ingestionLimits.upsertProjectLimit.useMutation({
    onSuccess: () => utils.ingestionLimits.invalidate(),
    // The limit dialog shows the error instead of the default toast.
    onError: () => {},
  });
  const deleteMutation = api.ingestionLimits.deleteProjectLimit.useMutation({
    onSuccess: () => utils.ingestionLimits.invalidate(),
    // The confirmation dialog shows the error instead of the default toast.
    onError: () => {},
  });

  if (limitsQuery.isError) {
    return (
      <ErrorBanner
        message="Failed to load ingestion limits"
        onRetry={limitsQuery.refetch}
        isRetrying={limitsQuery.isFetching}
      />
    );
  }
  if (limitsQuery.isPending) {
    return <p className="text-muted-foreground text-sm">Loading limits...</p>;
  }

  const { orgId, orgLimits, projectLimits, canManageOrgLimits } =
    limitsQuery.data;

  return (
    <ConfirmationDialogController<IngestionLimitView>
      title={(limit) =>
        `Remove ${INTERVAL_LABELS[limit.interval].toLowerCase()} limit?`
      }
      text="This project will no longer be capped by this limit. Other limits still apply."
      confirmLabel="Remove limit"
      variant="destructive"
      loading={deleteMutation.isPending}
      error={
        deleteMutation.error
          ? formatActionError(deleteMutation.error, "Failed to remove limit.")
          : undefined
      }
      onAfterDismiss={deleteMutation.reset}
      onConfirm={async (limit) => {
        await deleteMutation.mutateAsync({ projectId, limitId: limit.id });
      }}
    >
      {({ openDialog: openRemoveDialog }) => (
        <DialogController<{
          interval: IngestionLimitInterval;
          existingLimit: IngestionLimitView | null;
        }>
          renderDialog={({ state, closeDialog }) => (
            <IngestionLimitDialog
              target={{
                type: "window",
                projectId,
                interval: state.interval,
                appliesTo: "This project",
                existingLimit: state.existingLimit,
              }}
              setsOrganizationRule={state.existingLimit?.enforcedByOrg ?? false}
              maxLimitValue={
                state.existingLimit?.enforcedByOrg
                  ? state.existingLimit.limitValue
                  : undefined
              }
              isSaving={upsertMutation.isPending}
              saveError={
                upsertMutation.error
                  ? formatActionError(
                      upsertMutation.error,
                      "Failed to save limit.",
                    )
                  : null
              }
              onSave={({ interval, limitValue }) =>
                upsertMutation.mutate(
                  { projectId, interval, limitValue },
                  { onSuccess: closeDialog },
                )
              }
            />
          )}
        >
          {({ openDialog }) => (
            <ProjectLimitsView
              projectLimits={projectLimits}
              organizationLimits={orgLimits}
              organizationSettingsHref={
                canManageOrgLimits
                  ? `/organization/${orgId}/settings/ingestion-limits`
                  : null
              }
              canEdit={canEdit}
              canDelete={(limit) => canEdit && !limit.enforcedByOrg}
              onSet={(interval) => {
                upsertMutation.reset();
                openDialog({ interval, existingLimit: null });
              }}
              onEdit={(limit) => {
                upsertMutation.reset();
                openDialog({ interval: limit.interval, existingLimit: limit });
              }}
              onDelete={openRemoveDialog}
            />
          )}
        </DialogController>
      )}
    </ConfirmationDialogController>
  );
}
