import { Switch } from "@/src/components/design-system/Switch/Switch";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import {
  type BlobStorageSharedFieldChange,
  type BlobStorageSharedFieldErrors,
  type BlobStorageSharedFormValues,
} from "@/src/features/blobstorage-integration/components/formValues";

const GZIP_APPLIES_SUBLABEL =
  "Compress exported files with gzip (.csv.gz, .json.gz, .jsonl.gz)";
const GZIP_PARQUET_SUBLABEL =
  "Parquet is a columnar format and is already compressed, so gzip does not apply.";

type CompressionFieldProps = {
  values: BlobStorageSharedFormValues;
  errors: BlobStorageSharedFieldErrors;
  onFieldChange: BlobStorageSharedFieldChange;
};

export function CompressionField({
  values,
  errors,
  onFieldChange,
}: CompressionFieldProps) {
  const isParquet = values.fileType === "PARQUET";
  return (
    <FormField
      label="Gzip Compression"
      sublabel={isParquet ? GZIP_PARQUET_SUBLABEL : GZIP_APPLIES_SUBLABEL}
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
  );
}
