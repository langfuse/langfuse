import { useId, type ReactNode } from "react";
import {
  type AnalyticsIntegrationExportSource,
  type ExportSourceContext,
} from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import { type RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import { BlobStorageSettingsCard } from "@/src/features/blobstorage-integration/components/BlobStorageSettingsCard";
import { StorageProviderFields } from "@/src/features/blobstorage-integration/components/StorageProviderFields";
import { ExportScheduleFields } from "@/src/features/blobstorage-integration/components/ExportScheduleFields";
import { ExportSourceField } from "@/src/features/blobstorage-integration/components/ExportSourceField";
import { ExportFieldGroupsField } from "@/src/features/blobstorage-integration/components/ExportFieldGroupsField";
import {
  type BlobStorageFieldChange,
  type BlobStorageFieldErrors,
  type BlobStorageFormValues,
} from "@/src/features/blobstorage-integration/components/formValues";

const GZIP_APPLIES_SUBLABEL =
  "Compress exported files with gzip (.csv.gz, .json.gz, .jsonl.gz)";
const GZIP_PARQUET_SUBLABEL =
  "Parquet is a columnar format and is already compressed, so gzip does not apply.";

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
  const isParquet = values.fileType === "PARQUET";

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
            <FormField
              label="Gzip Compression"
              sublabel={
                isParquet ? GZIP_PARQUET_SUBLABEL : GZIP_APPLIES_SUBLABEL
              }
              error={errors.compressed}
            >
              {({ id, inputDescribedById }) => (
                <Switch
                  id={id}
                  aria-describedby={inputDescribedById}
                  aria-invalid={errors.compressed ? true : undefined}
                  aria-label="Compress exported files"
                  checked={Boolean(values.compressed)}
                  disabled={isParquet}
                  onCheckedChange={
                    isParquet
                      ? undefined
                      : (checked) => onFieldChange("compressed", checked)
                  }
                />
              )}
            </FormField>
          </div>
        </BlobStorageSettingsCard>
        <ExportFieldGroupsField
          values={values}
          errors={errors}
          onFieldChange={onFieldChange}
        />
        <BlobStorageSettingsCard
          title="Export enabled"
          description="Scheduled exports run only while this is on. The change applies when you save."
        >
          <div className="flex flex-col gap-1 p-4">
            <Switch
              id="blob-storage-enabled"
              aria-invalid={errors.enabled ? true : undefined}
              aria-label="Export enabled"
              checked={Boolean(values.enabled)}
              onCheckedChange={(checked) => onFieldChange("enabled", checked)}
            />
            {errors.enabled ? <FormError message={errors.enabled} /> : null}
          </div>
        </BlobStorageSettingsCard>
      </form>
      <div className="flex gap-2">
        <Button text="Save" type="submit" form={formId} loading={isSaving} />
        {children}
      </div>
    </div>
  );
}
