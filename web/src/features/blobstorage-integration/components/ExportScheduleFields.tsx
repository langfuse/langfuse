import { Input } from "@/src/components/design-system/fields/Input/Input";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { BlobStorageFormField } from "@/src/features/blobstorage-integration/components/BlobStorageFormField";
import {
  type BlobStorageFieldChange,
  type BlobStorageFieldErrors,
  fieldControlProps,
  type BlobStorageFormValues,
} from "@/src/features/blobstorage-integration/components/formValues";

const FILE_TYPE_SUBLABEL = "The file format for exported data.";

const FILE_TYPE_OPTIONS = [
  {
    value: "PARQUET" as const,
    label: "Parquet — columnar, gzip does not apply",
  },
  { value: "JSONL" as const, label: "JSONL" },
  { value: "CSV" as const, label: "CSV" },
  { value: "JSON" as const, label: "JSON" },
];

type ExportScheduleFieldsProps = {
  values: BlobStorageFormValues;
  errors: BlobStorageFieldErrors;
  onFieldChange: BlobStorageFieldChange;
};

function todayInputValue(): string {
  const today = new Date();
  const month = String(today.getMonth() + 1).padStart(2, "0");
  const day = String(today.getDate()).padStart(2, "0");
  return `${today.getFullYear()}-${month}-${day}`;
}

function dateInputValue(
  value: BlobStorageFormValues["exportStartDate"],
): string {
  if (value instanceof Date) return value.toISOString().split("T")[0] ?? "";
  return "";
}

export const ExportScheduleFields = ({
  values,
  errors,
  onFieldChange,
}: ExportScheduleFieldsProps) => {
  return (
    <>
      <BlobStorageFormField
        label="Export Frequency"
        sublabel="How often the data should be exported. Changes are taken into consideration from the next run onwards."
        error={errors.exportFrequency}
      >
        <SelectInput
          {...fieldControlProps("exportFrequency", errors)}
          aria-label="Export Frequency"
          value={values.exportFrequency}
          onValueChange={(value) =>
            onFieldChange(
              "exportFrequency",
              value as BlobStorageFormValues["exportFrequency"],
            )
          }
          placeholder="Select frequency"
          options={[
            { value: "every_20_minutes", label: "Every 20 Minutes" },
            { value: "hourly", label: "Hourly" },
            { value: "daily", label: "Daily" },
            { value: "weekly", label: "Weekly" },
          ]}
        />
      </BlobStorageFormField>

      <BlobStorageFormField
        label="File Type"
        sublabel={FILE_TYPE_SUBLABEL}
        error={errors.fileType}
      >
        <SelectInput
          {...fieldControlProps("fileType", errors)}
          aria-label="File Type"
          value={values.fileType ?? "PARQUET"}
          onValueChange={(value) =>
            onFieldChange(
              "fileType",
              value as NonNullable<BlobStorageFormValues["fileType"]>,
            )
          }
          placeholder="Select file type"
          options={FILE_TYPE_OPTIONS}
        />
      </BlobStorageFormField>

      <BlobStorageFormField
        label="Export Mode"
        sublabel='Choose when to start exporting data. "Today" and "Custom date" modes will not include historical data before the specified date.'
        error={errors.exportMode}
      >
        <SelectInput
          {...fieldControlProps("exportMode", errors)}
          aria-label="Export Mode"
          value={values.exportMode ?? "FULL_HISTORY"}
          onValueChange={(value) =>
            onFieldChange(
              "exportMode",
              value as NonNullable<BlobStorageFormValues["exportMode"]>,
            )
          }
          placeholder="Select export mode"
          options={[
            { value: "FULL_HISTORY" as const, label: "Full history" },
            { value: "FROM_TODAY" as const, label: "Today" },
            { value: "FROM_CUSTOM_DATE" as const, label: "Custom date" },
          ]}
        />
      </BlobStorageFormField>

      {values.exportMode === "FROM_CUSTOM_DATE" ? (
        <BlobStorageFormField
          label="Export Start Date"
          sublabel="Data before this date will not be included in exports"
          error={errors.exportStartDate}
        >
          <Input
            {...fieldControlProps("exportStartDate", errors)}
            aria-label="Export Start Date"
            type="date"
            max={todayInputValue()}
            value={dateInputValue(values.exportStartDate)}
            onChange={(event) => {
              const date = event.target.value
                ? new Date(event.target.value)
                : null;
              onFieldChange("exportStartDate", date);
            }}
          />
        </BlobStorageFormField>
      ) : null}
    </>
  );
};
