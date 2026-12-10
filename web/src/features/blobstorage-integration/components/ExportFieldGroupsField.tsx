import { Banner } from "@/src/components/design-system/Banner/Banner";
import {
  EXPORT_FIELD_GROUP_OPTIONS,
  SCORE_EXPORT_CORE_FIELD_GROUP_OPTION,
  SCORE_EXPORT_FIELD_GROUP_OPTIONS,
  TRACE_EXPORT_FIELD_GROUP_OPTIONS,
} from "@langfuse/shared";
import { BlobStorageFormField } from "@/src/features/blobstorage-integration/components/BlobStorageFormField";
import { FieldGroupCheckbox } from "@/src/features/blobstorage-integration/components/FieldGroupCheckbox";
import {
  type BlobStorageFieldChange,
  type BlobStorageFieldErrors,
  type BlobStorageFormValues,
} from "@/src/features/blobstorage-integration/components/formValues";

type ExportFieldGroupsFieldProps = {
  values: BlobStorageFormValues;
  errors: BlobStorageFieldErrors;
  onFieldChange: BlobStorageFieldChange;
};

function observationGroupDescription(
  option: (typeof EXPORT_FIELD_GROUP_OPTIONS)[number],
  isParquetExport: boolean,
  isLegacyOnlyExport: boolean,
): string {
  if (isParquetExport && isLegacyOnlyExport)
    return option.legacyParquetDescription;
  if (isParquetExport) return option.parquetDescription;
  if (isLegacyOnlyExport) return option.legacyDescription;
  return option.description;
}

function fieldGroupsSublabel(
  includesLegacyExport: boolean,
  isLegacyOnlyExport: boolean,
): string {
  const base =
    "Choose which field groups to include in the exports. Deselect large groups (e.g. Input / Output) to reduce export size, or privacy-sensitive groups (e.g. Metadata) to avoid storing user data.";
  if (!includesLegacyExport) return base;
  if (isLegacyOnlyExport) {
    return `${base} Field groups that only exist on the enriched observations (e.g. Trace Context) are not available for this export source.`;
  }
  return `${base} Fields that only exist on the enriched observations (e.g. Trace Context) are omitted from the legacy observations export.`;
}

export const ExportFieldGroupsField = ({
  values,
  errors,
  onFieldChange,
}: ExportFieldGroupsFieldProps) => {
  const watchedExportSource = values.exportSource;
  const isParquetExport = values.fileType === "PARQUET";
  const isLegacyOnlyExport = watchedExportSource === "TRACES_OBSERVATIONS";
  const includesLegacyExport =
    watchedExportSource === "TRACES_OBSERVATIONS" ||
    watchedExportSource === "TRACES_OBSERVATIONS_EVENTS";
  const selected = values.exportFieldGroups ?? [];

  return (
    <BlobStorageFormField
      label="Export Field Groups"
      sublabel={fieldGroupsSublabel(includesLegacyExport, isLegacyOnlyExport)}
      error={errors.exportFieldGroups}
    >
      <div className="flex flex-col gap-3">
        {includesLegacyExport ? (
          <div className="flex flex-col gap-2">
            <div className="text-sm font-bold">Traces</div>
            {TRACE_EXPORT_FIELD_GROUP_OPTIONS.map((option) =>
              option.value === "trace_core" ? (
                <FieldGroupCheckbox
                  key={option.value}
                  id="field-group-trace-core"
                  required
                  label={option.label}
                  description={option.description}
                />
              ) : (
                <FieldGroupCheckbox
                  key={option.value}
                  value={option.value}
                  label={option.label}
                  description={option.description}
                  selected={selected}
                  onChange={(next) => onFieldChange("exportFieldGroups", next)}
                />
              ),
            )}
            <Banner variant="warning">
              Trace field groups can only be set here. The public API
              doesn&apos;t show them, and updating field groups through the API
              keeps this selection.
            </Banner>
          </div>
        ) : null}
        <div className="text-sm font-bold">Observations</div>
        <div className="flex flex-col gap-2">
          {EXPORT_FIELD_GROUP_OPTIONS.filter(
            (option) => !isLegacyOnlyExport || option.includedInLegacyExport,
          ).map((option) =>
            option.value === "core" ? (
              <FieldGroupCheckbox
                key={option.value}
                id="field-group-core"
                required
                label={option.label}
                description={observationGroupDescription(
                  option,
                  isParquetExport,
                  isLegacyOnlyExport,
                )}
              />
            ) : (
              <FieldGroupCheckbox
                key={option.value}
                value={option.value}
                label={option.label}
                description={observationGroupDescription(
                  option,
                  isParquetExport,
                  isLegacyOnlyExport,
                )}
                selected={selected}
                onChange={(next) => onFieldChange("exportFieldGroups", next)}
              />
            ),
          )}
        </div>
        <div className="text-sm font-bold">Scores</div>
        <div className="flex flex-col gap-2">
          <FieldGroupCheckbox
            id="field-group-score-core"
            required
            label={SCORE_EXPORT_CORE_FIELD_GROUP_OPTION.label}
            description={SCORE_EXPORT_CORE_FIELD_GROUP_OPTION.description}
          />
          {SCORE_EXPORT_FIELD_GROUP_OPTIONS.map((option) => (
            <FieldGroupCheckbox
              key={option.value}
              value={option.value}
              label={option.label}
              description={option.description}
              selected={selected}
              onChange={(next) => onFieldChange("exportFieldGroups", next)}
            />
          ))}
        </div>
      </div>
    </BlobStorageFormField>
  );
};
