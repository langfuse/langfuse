import { useId, type ReactNode } from "react";
import {
  type AnalyticsIntegrationExportSource,
  type ExportSourceContext,
} from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { type RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import { BlobStorageSettingsCard } from "@/src/features/blobstorage-integration/components/BlobStorageSettingsCard";
import { StorageProviderFields } from "@/src/features/blobstorage-integration/components/StorageProviderFields";
import { ExportScheduleFields } from "@/src/features/blobstorage-integration/components/ExportScheduleFields";
import { ExportSourceField } from "@/src/features/blobstorage-integration/components/ExportSourceField";
import { CompressionField } from "@/src/features/blobstorage-integration/components/CompressionField";
import { ExportEnabledCard } from "@/src/features/blobstorage-integration/components/ExportEnabledCard";
import { ExportFieldGroupsField } from "@/src/features/blobstorage-integration/components/ExportFieldGroupsField";
import {
  type BlobStorageFieldChange,
  type BlobStorageFieldErrors,
  type BlobStorageFormValues,
} from "@/src/features/blobstorage-integration/components/formValues";

export type BlobStorageIntegrationFormViewProps = {
  values: BlobStorageFormValues;
  errors: BlobStorageFieldErrors;
  isSelfHosted: boolean;
  exportSourceCtx: ExportSourceContext;
  persistedExportSource: AnalyticsIntegrationExportSource | null | undefined;
  crossAccountRoleArn: string | null;
  roleAuthRequiresUpgrade: boolean;
  externalId: RevealableExternalId;
  isSaving: boolean;
  onFieldChange: BlobStorageFieldChange;
  onSubmit: () => void;
  children?: ReactNode;
};

export function BlobStorageIntegrationFormView({
  values,
  errors,
  isSelfHosted,
  exportSourceCtx,
  persistedExportSource,
  crossAccountRoleArn,
  roleAuthRequiresUpgrade,
  externalId,
  isSaving,
  onFieldChange,
  onSubmit,
  children,
}: BlobStorageIntegrationFormViewProps) {
  const formId = useId();

  return (
    <div className="flex flex-col gap-5">
      <form
        id={formId}
        className="flex flex-col gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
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
              isSelfHosted={isSelfHosted}
              crossAccountRoleArn={crossAccountRoleArn}
              roleAuthRequiresUpgrade={roleAuthRequiresUpgrade}
              externalId={externalId}
              onFieldChange={onFieldChange}
            />
          </div>
        </BlobStorageSettingsCard>
        <BlobStorageSettingsCard
          title="Export settings"
          description="How often data is exported, and in which format."
        >
          <div className="flex flex-col gap-5 p-4">
            <ExportScheduleFields
              values={values}
              errors={errors}
              onFieldChange={onFieldChange}
            />
            <ExportSourceField
              values={values}
              errors={errors}
              persistedExportSource={persistedExportSource}
              exportSourceCtx={exportSourceCtx}
              onFieldChange={onFieldChange}
            />
            <CompressionField
              values={values}
              errors={errors}
              onFieldChange={onFieldChange}
            />
          </div>
        </BlobStorageSettingsCard>
        <ExportFieldGroupsField
          values={values}
          errors={errors}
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
        {children}
      </div>
    </div>
  );
}
