import { useId, type ReactNode } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/src/components/design-system/Button/Button";
import { type RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import { BlobStorageSettingsCard } from "@/src/features/blobstorage-integration/components/BlobStorageSettingsCard";
import { StorageProviderFields } from "@/src/features/blobstorage-integration/components/StorageProviderFields";
import { ExportScheduleFields } from "@/src/features/blobstorage-integration/components/ExportScheduleFields";
import { CompressionField } from "@/src/features/blobstorage-integration/components/CompressionField";
import { ExportEnabledCard } from "@/src/features/blobstorage-integration/components/ExportEnabledCard";
import { useBlobStorageDraftForm } from "@/src/features/blobstorage-integration/components/useBlobStorageDraftForm";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import {
  auditLogExportFormSchema,
  type AuditLogExportFormSchema,
} from "@/src/ee/features/audit-log-export/types";
import { type AuditLogExportFormValues } from "@/src/ee/features/audit-log-export/formValues";
import { AuditLogFieldGroupsField } from "@/src/ee/features/audit-log-export/components/AuditLogFieldGroupsField";

// Disposable draft: the container keys it on organization and config
// existence and discards it by remounting.
export function AuditLogExportForm({
  initialValues,
  crossAccountRoleArn,
  roleAuthRequiresUpgrade,
  externalId,
  isSaving,
  onSubmit,
  children,
}: {
  initialValues: AuditLogExportFormValues;
  crossAccountRoleArn: string | null;
  roleAuthRequiresUpgrade: boolean;
  externalId: RevealableExternalId;
  isSaving: boolean;
  // Call `onSaved` with the stored `enabled` once the values are persisted; a
  // failed save never calls it, so the draft stays dirty.
  onSubmit: (
    values: AuditLogExportFormSchema,
    onSaved: (saved: { enabled: boolean }) => void,
  ) => void;
  // Actions on the persisted export, rendered next to Save.
  children?: (state: { isDirty: boolean }) => ReactNode;
}) {
  const formId = useId();
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const { values, errors, isDirty, submit, onFieldChange } =
    useBlobStorageDraftForm({
      resolver: zodResolver(auditLogExportFormSchema),
      initialValues,
      onSubmit,
    });

  return (
    <div className="flex flex-col gap-5">
      <form
        id={formId}
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <BlobStorageSettingsCard
          title="Destination"
          description="Where exported files are written."
        >
          <div className="flex flex-col gap-5 p-4">
            <StorageProviderFields
              values={values}
              errors={errors}
              isSelfHosted={!isLangfuseCloud}
              crossAccountRoleArn={crossAccountRoleArn}
              roleAuthRequiresUpgrade={roleAuthRequiresUpgrade}
              externalId={externalId}
              onFieldChange={onFieldChange}
            />
          </div>
        </BlobStorageSettingsCard>
        <BlobStorageSettingsCard
          title="Export settings"
          description="How often audit logs are exported, and in which format."
        >
          <div className="flex flex-col gap-5 p-4">
            <ExportScheduleFields
              values={values}
              errors={errors}
              onFieldChange={onFieldChange}
            />
            <CompressionField
              values={values}
              errors={errors}
              onFieldChange={onFieldChange}
            />
          </div>
        </BlobStorageSettingsCard>
        <AuditLogFieldGroupsField
          values={values}
          onFieldChange={onFieldChange}
        />
        <ExportEnabledCard
          values={values}
          errors={errors}
          onFieldChange={onFieldChange}
        />
      </form>
      <div className="flex gap-2">
        <Button text="Save" type="submit" form={formId} loading={isSaving} />
        {children?.({ isDirty })}
      </div>
    </div>
  );
}
