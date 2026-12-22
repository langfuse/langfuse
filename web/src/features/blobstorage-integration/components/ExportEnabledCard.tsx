import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Switch } from "@/src/components/design-system/Switch/Switch";
import { BlobStorageSettingsCard } from "@/src/features/blobstorage-integration/components/BlobStorageSettingsCard";
import {
  type BlobStorageSharedFieldChange,
  type BlobStorageSharedFieldErrors,
  type BlobStorageSharedFormValues,
} from "@/src/features/blobstorage-integration/components/formValues";

type ExportEnabledCardProps = {
  values: BlobStorageSharedFormValues;
  errors: BlobStorageSharedFieldErrors;
  onFieldChange: BlobStorageSharedFieldChange;
};

export function ExportEnabledCard({
  values,
  errors,
  onFieldChange,
}: ExportEnabledCardProps) {
  return (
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
  );
}
