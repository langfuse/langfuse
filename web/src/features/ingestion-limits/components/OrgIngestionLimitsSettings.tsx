import { ErrorBanner } from "@/src/components/design-system/ErrorBanner/ErrorBanner";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { api } from "@/src/utils/api";
import {
  IngestionLimitDialog,
  type IngestionLimitDialogTarget,
} from "./presentation/IngestionLimitDialog";
import {
  INTERVAL_LABELS,
  type IngestionLimitView,
} from "./presentation/ingestionLimitDisplay";
import { OrganizationLimitsView } from "./presentation/OrganizationLimitsView";

const APPLIES_TO_ALL_PROJECTS = "All projects in this organization";

export function OrgIngestionLimitsSettings({ orgId }: { orgId: string }) {
  const canEdit = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "organization:update",
  });

  const utils = api.useUtils();
  const limitsQuery = api.ingestionLimits.listByOrg.useQuery(
    { orgId },
    { meta: { silentAllErrors: true } },
  );
  const upsertMutation = api.ingestionLimits.upsertOrgLimit.useMutation({
    onSuccess: () => utils.ingestionLimits.invalidate(),
    // The limit dialog shows the error instead of the default toast.
    onError: () => {},
  });
  const deleteMutation = api.ingestionLimits.deleteOrgLimit.useMutation({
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

  const { orgLimits, projectLimits, projects } = limitsQuery.data;

  return (
    <ConfirmationDialogController<{
      limit: IngestionLimitView;
      projectName: string | null;
    }>
      title={({ limit }) =>
        `Remove ${INTERVAL_LABELS[limit.interval].toLowerCase()} limit?`
      }
      text={({ projectName }) =>
        `${projectName ?? APPLIES_TO_ALL_PROJECTS} will no longer be capped by this limit. Other limits still apply.`
      }
      confirmLabel="Remove limit"
      variant="destructive"
      loading={deleteMutation.isPending}
      error={
        deleteMutation.error
          ? formatActionError(deleteMutation.error, "Failed to remove limit.")
          : undefined
      }
      onAfterDismiss={deleteMutation.reset}
      onConfirm={async ({ limit }) => {
        await deleteMutation.mutateAsync({ orgId, limitId: limit.id });
      }}
    >
      {({ openDialog: openRemoveDialog }) => (
        <DialogController<IngestionLimitDialogTarget>
          renderDialog={({ state, closeDialog }) => (
            <IngestionLimitDialog
              target={state}
              setsOrganizationRule={
                state.type === "choose-project" || state.projectId !== null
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
              onSave={(input) =>
                upsertMutation.mutate(
                  { orgId, ...input },
                  { onSuccess: closeDialog },
                )
              }
            />
          )}
        >
          {({ openDialog }) => {
            const openLimitDialog = (target: IngestionLimitDialogTarget) => {
              upsertMutation.reset();
              openDialog(target);
            };

            return (
              <OrganizationLimitsView
                organizationLimits={orgLimits}
                projectLimits={projectLimits}
                canEdit={canEdit}
                canAddProjectLimit={canEdit && projects.length > 0}
                onSet={(interval) =>
                  openLimitDialog({
                    type: "window",
                    projectId: null,
                    interval,
                    appliesTo: APPLIES_TO_ALL_PROJECTS,
                    existingLimit: null,
                  })
                }
                onEdit={(limit) =>
                  openLimitDialog({
                    type: "window",
                    projectId: null,
                    interval: limit.interval,
                    appliesTo: APPLIES_TO_ALL_PROJECTS,
                    existingLimit: limit,
                  })
                }
                onDelete={(limit) =>
                  openRemoveDialog({ limit, projectName: null })
                }
                onAddProjectLimit={() =>
                  openLimitDialog({
                    type: "choose-project",
                    projects,
                    existingLimits: projectLimits,
                  })
                }
                onEditProjectLimit={(limit) =>
                  openLimitDialog({
                    type: "window",
                    projectId: limit.projectId,
                    interval: limit.interval,
                    appliesTo: limit.projectName,
                    existingLimit: limit,
                  })
                }
                onDeleteProjectLimit={(limit) =>
                  openRemoveDialog({ limit, projectName: limit.projectName })
                }
              />
            );
          }}
        </DialogController>
      )}
    </ConfirmationDialogController>
  );
}
