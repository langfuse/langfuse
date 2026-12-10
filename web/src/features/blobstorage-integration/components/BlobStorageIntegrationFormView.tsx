import { useId, type ReactNode } from "react";
import {
  type AnalyticsIntegrationExportSource,
  type ExportSourceContext,
} from "@langfuse/shared";
import { Button } from "@/src/components/design-system/Button/Button";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox";
import { type RevealableExternalId } from "@/src/ee/features/storage-role-auth/components/types";
import { StorageProviderFields } from "@/src/features/blobstorage-integration/components/StorageProviderFields";
import { ExportScheduleFields } from "@/src/features/blobstorage-integration/components/ExportScheduleFields";
import { ExportSourceField } from "@/src/features/blobstorage-integration/components/ExportSourceField";
import { ExportFieldGroupsField } from "@/src/features/blobstorage-integration/components/ExportFieldGroupsField";
import { BlobStorageFormField } from "@/src/features/blobstorage-integration/components/BlobStorageFormField";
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
    <>
      <form
        id={formId}
        className="flex flex-col gap-3"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <StorageProviderFields
          values={values}
          errors={errors}
          isSelfHosted={isSelfHosted}
          crossAccountRoleArn={crossAccountRoleArn}
          roleAuthRequiresUpgrade={roleAuthRequiresUpgrade}
          externalId={externalId}
          onFieldChange={onFieldChange}
        />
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
        <ExportFieldGroupsField
          values={values}
          errors={errors}
          onFieldChange={onFieldChange}
        />
        <BlobStorageFormField
          label="Gzip Compression"
          sublabel={isParquet ? GZIP_PARQUET_SUBLABEL : GZIP_APPLIES_SUBLABEL}
          error={errors.compressed}
        >
          <Checkbox
            aria-label="Gzip Compression"
            checked={Boolean(values.compressed)}
            disabled={isParquet}
            onCheckedChange={(checked) =>
              onFieldChange("compressed", checked === true)
            }
          />
        </BlobStorageFormField>
        <BlobStorageFormField label="Export enabled" error={errors.enabled}>
          <Checkbox
            aria-label="Export enabled"
            checked={Boolean(values.enabled)}
            onCheckedChange={(checked) =>
              onFieldChange("enabled", checked === true)
            }
          />
        </BlobStorageFormField>
      </form>
      <div className="mt-8 flex gap-2">
        <Button text="Save" type="submit" form={formId} loading={isSaving} />
        {children}
      </div>
    </>
  );
}
