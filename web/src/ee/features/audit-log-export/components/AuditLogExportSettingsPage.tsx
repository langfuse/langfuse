import { useState } from "react";
import { ArrowLeft } from "@langfuse/icons";
import Header from "@/src/components/layouts/header";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { PlanLockedPage } from "@/src/features/plan-locks/components/PlanLockedPage/PlanLockedPage";
import { IntegrationSettingsSkeleton } from "@/src/features/analytics-integrations/components/IntegrationSettingsSkeleton";
import { BlobStorageStatusSection } from "@/src/features/blobstorage-integration/components/BlobStorageStatusSection";
import { RoleAuthPausedDialog } from "@/src/features/blobstorage-integration/components/RoleAuthPausedDialog";
import { BlobStorageExportActions } from "@/src/features/blobstorage-integration/components/BlobStorageExportActions";
import { getBlobStorageStatus } from "@/src/features/blobstorage-integration/useBlobStorageIntegration";
import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useExternalIdReveal } from "@/src/ee/features/storage-role-auth/useExternalIdReveal";
import {
  api,
  reportTrpcErrorWithoutToast,
  type RouterOutputs,
} from "@/src/utils/api";
import { buildAuditLogExportFormValues } from "@/src/ee/features/audit-log-export/formValues";
import { AuditLogExportForm } from "@/src/ee/features/audit-log-export/components/AuditLogExportForm";

type AuditLogExportState = RouterOutputs["auditLogExport"]["get"];

export function AuditLogExportSettingsPage({
  orgId,
  showAuditLogsLink,
}: {
  orgId: string;
  // False when the audit logs page itself is not shown.
  showAuditLogsLink: boolean;
}) {
  const hasAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "orgAuditLogExport:CRUD",
  });
  const hasAuditLogs = useHasEntitlement("audit-logs");
  const hasScheduledExports = useHasEntitlement("scheduled-blob-exports");
  const isEntitled = hasAuditLogs && hasScheduledExports;
  const query = api.auditLogExport.get.useQuery(
    { orgId },
    {
      // Not gated on the entitlements: after a downgrade the page still shows
      // why the export stopped and lets the user delete it.
      enabled: hasAccess,
      refetchOnWindowFocus: false,
      // Poll while an export is in flight so the status moves on by itself.
      refetchInterval: (q) => {
        const status = getBlobStorageStatus(q.state.data?.config ?? null);
        return status === "running" || status === "queued" ? 5_000 : false;
      },
    },
  );
  const config = query.data?.config ?? null;

  const body = (() => {
    if (!hasAccess) {
      return (
        <Banner title="Access denied">
          Contact your organization owner or admin to set up the audit log
          export.
        </Banner>
      );
    }
    if (!isEntitled) {
      return (
        <div className="flex flex-col items-start gap-4">
          <PlanLockedPage lock={hasAuditLogs ? "blob-exports" : "audit-logs"}>
            <p className="text-muted-foreground text-sm">
              Exporting audit logs to your own storage is an Enterprise feature.
            </p>
          </PlanLockedPage>
          {config && (
            <>
              <BlobStorageStatusSection config={config} />
              <DeleteExportButton orgId={orgId} />
            </>
          )}
        </div>
      );
    }
    if (!query.data) return <IntegrationSettingsSkeleton />;
    return (
      <>
        {config && <BlobStorageStatusSection config={config} />}
        <AuditLogExportContainer orgId={orgId} state={query.data} />
      </>
    );
  })();

  return (
    <div className="flex flex-col gap-5">
      <div>
        {showAuditLogsLink && (
          <Button
            text="Back to audit logs"
            icon={ArrowLeft}
            variant="ghost"
            size="sm"
            href={`/organization/${orgId}/settings/audit-logs`}
          />
        )}
        <Header
          title="Scheduled audit log export"
          status={hasAccess ? getBlobStorageStatus(config) : undefined}
          help={{
            description:
              "Learn more about exporting audit logs to blob storage",
            href: "https://langfuse.com/docs/administration/audit-logs",
          }}
        />
        <p className="text-muted-foreground text-sm">
          Export the audit logs of this organization and all of its projects to
          Amazon S3, S3-compatible storage, Azure Blob Storage, or Google Cloud
          Storage on a schedule, for example to feed a SIEM. The export includes
          both change and access events. Each export contains the events
          recorded since the previous one. Use &quot;Validate&quot; to upload a
          small test file, and &quot;Run now&quot; to start an export
          immediately.
        </p>
      </div>
      {body}
    </div>
  );
}

// Holds the error of the last failed action, shown inline instead of a toast.
function useActionError() {
  const [actionError, setActionError] = useState<string | null>(null);
  const onActionError = (error: unknown, fallback: string) => {
    reportTrpcErrorWithoutToast(error, "audit_log_export");
    setActionError(formatActionError(error, fallback));
  };
  return { actionError, setActionError, onActionError };
}

function useDeleteAuditLogExport(
  orgId: string,
  onError: (error: unknown) => void,
) {
  const utils = api.useUtils();
  return api.auditLogExport.delete.useMutation({
    onSuccess: () => {
      utils.auditLogExport.getExternalId.reset({ orgId });
      utils.auditLogExport.invalidate();
    },
    onError,
  });
}

// The only action left once the plan no longer includes the export: removing
// it and its stored credentials.
function DeleteExportButton({ orgId }: { orgId: string }) {
  const { actionError, setActionError, onActionError } = useActionError();
  const mutDelete = useDeleteAuditLogExport(orgId, (error) =>
    onActionError(error, "Couldn't delete the export. Try again."),
  );
  return (
    <div className="flex flex-col items-start gap-2">
      <Button
        text="Delete export"
        variant="destructive"
        loading={mutDelete.isPending}
        onClick={() => {
          if (
            confirm(
              "Are you sure you want to delete the audit log export for this organization?",
            )
          ) {
            setActionError(null);
            mutDelete.mutate({ orgId });
          }
        }}
      />
      <FormError message={actionError} announce />
    </div>
  );
}

// Owns the mutations and the actions on the persisted export.
function AuditLogExportContainer({
  orgId,
  state,
}: {
  orgId: string;
  state: AuditLogExportState;
}) {
  const { config, crossAccountRoleArn, roleAuthRequiresUpgrade } = state;
  const capture = usePostHogClientCapture();
  const utils = api.useUtils();

  const reveal = useExternalIdReveal(Boolean(config?.hasExternalId));
  const externalIdQuery = api.auditLogExport.getExternalId.useQuery(
    { orgId },
    { enabled: reveal.enabled },
  );
  const externalId = reveal.toRevealable(externalIdQuery);

  const { actionError, setActionError, onActionError } = useActionError();
  // The test file of the last successful validation.
  const [validatedFile, setValidatedFile] = useState<string | null>(null);
  // Each action replaces the outcome of the previous one.
  const startAction = () => {
    setActionError(null);
    setValidatedFile(null);
  };

  const mut = api.auditLogExport.update.useMutation({
    onMutate: startAction,
    // Saving can replace or remove the external ID, so its cached value is
    // cleared before the refetch.
    onSuccess: async () => {
      await utils.auditLogExport.getExternalId.reset({ orgId });
      await utils.auditLogExport.invalidate();
    },
    onError: (error) =>
      onActionError(error, "Couldn't save the audit log export. Try again."),
  });
  const mutDelete = useDeleteAuditLogExport(orgId, (error) =>
    onActionError(error, "Couldn't reset the export. Try again."),
  );
  const mutRunNow = api.auditLogExport.runNow.useMutation({
    onMutate: startAction,
    onSuccess: () => {
      utils.auditLogExport.invalidate();
    },
    onError: (error) =>
      onActionError(error, "Couldn't start the export. Try again."),
  });
  const mutValidate = api.auditLogExport.validate.useMutation({
    onMutate: startAction,
    onSuccess: (data) => setValidatedFile(data.testFileName),
    onError: (error) =>
      onActionError(error, "Couldn't validate the storage. Try again."),
  });

  return (
    <DialogController renderDialog={() => <RoleAuthPausedDialog />}>
      {({ openDialog }) => (
        <>
          <AuditLogExportForm
            key={`${orgId}:${config ? "configured" : "new"}`}
            initialValues={buildAuditLogExportFormValues(config ?? undefined)}
            crossAccountRoleArn={crossAccountRoleArn}
            roleAuthRequiresUpgrade={roleAuthRequiresUpgrade}
            externalId={externalId}
            isSaving={mut.isPending}
            onSubmit={(values, onSaved) => {
              capture("integrations:audit_log_export_form_submitted");
              mut.mutate(
                { orgId, ...values },
                {
                  onSuccess: (saved) => {
                    onSaved(saved);
                    // A save that mints a new external ID comes back disabled.
                    if (values.enabled && !saved.enabled) openDialog();
                  },
                },
              );
            }}
          >
            {({ isDirty }) => (
              <BlobStorageExportActions
                isDirty={isDirty}
                isConfigured={Boolean(config)}
                isEnabled={Boolean(config?.enabled)}
                validate={{
                  isPending: mutValidate.isPending,
                  onClick: () => mutValidate.mutate({ orgId }),
                }}
                runNow={{
                  isPending: mutRunNow.isPending,
                  onClick: () => mutRunNow.mutate({ orgId }),
                  title:
                    "Trigger an immediate export of all audit logs since the last export",
                  confirmMessage:
                    "Are you sure you want to run the audit log export now? This will export all audit logs since the last export.",
                }}
                reset={{
                  isPending: mutDelete.isPending,
                  onClick: () => {
                    startAction();
                    mutDelete.mutate({ orgId });
                  },
                  confirmMessage:
                    "Are you sure you want to reset the audit log export for this organization?",
                }}
              />
            )}
          </AuditLogExportForm>
          <FormError message={actionError} announce />
          {validatedFile && (
            <p role="status" className="text-muted-foreground text-sm">
              Validation succeeded. Uploaded the test file {validatedFile}.
            </p>
          )}
        </>
      )}
    </DialogController>
  );
}
