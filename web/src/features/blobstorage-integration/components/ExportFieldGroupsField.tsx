import { Banner } from "@/src/components/design-system/Banner/Banner";
import {
  EXPORT_FIELD_GROUP_OPTIONS,
  SCORE_EXPORT_CORE_FIELD_GROUP_OPTION,
  SCORE_EXPORT_FIELD_GROUP_OPTIONS,
  TRACE_EXPORT_FIELD_GROUP_OPTIONS,
} from "@langfuse/shared";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { BlobStorageSettingsCard } from "@/src/features/blobstorage-integration/components/BlobStorageSettingsCard";
import {
  ExportFieldGroupTable,
  type ExportFieldGroupRow,
} from "@/src/features/blobstorage-integration/components/ExportFieldGroupTable";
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

function observationColumns(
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

function fieldGroupsDescription(
  includesLegacyExport: boolean,
  isLegacyOnlyExport: boolean,
): string {
  const base =
    "Choose which field groups to include. Deselect large groups (e.g. Input / Output) to reduce export size, or privacy-sensitive groups (e.g. Metadata) to avoid storing user data.";
  if (!includesLegacyExport) return base;
  if (isLegacyOnlyExport) {
    return `${base} Groups that only exist on the enriched observations (e.g. Trace Context) are not available for this export source.`;
  }
  return `${base} Fields that only exist on the enriched observations (e.g. Trace Context) are omitted from the legacy observations export.`;
}

type FieldGroups = NonNullable<BlobStorageFormValues["exportFieldGroups"]>;

function toggleGroup(
  selected: FieldGroups,
  value: FieldGroups[number],
  checked: boolean,
): FieldGroups {
  if (!checked) return selected.filter((group) => group !== value);
  if (selected.includes(value)) return selected;
  return [...selected, value];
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

  const onToggle = (value: string, checked: boolean) => {
    onFieldChange(
      "exportFieldGroups",
      toggleGroup(selected, value as FieldGroups[number], checked),
    );
  };

  const traceRows: ExportFieldGroupRow[] = TRACE_EXPORT_FIELD_GROUP_OPTIONS.map(
    (option) => ({
      key: option.value,
      label: option.label,
      columns: option.description,
      required: option.value === "trace_core",
      value: option.value === "trace_core" ? null : option.value,
    }),
  );

  const observationRows: ExportFieldGroupRow[] =
    EXPORT_FIELD_GROUP_OPTIONS.filter(
      (option) => !isLegacyOnlyExport || option.includedInLegacyExport,
    ).map((option) => ({
      key: option.value,
      label: option.label,
      columns: observationColumns(option, isParquetExport, isLegacyOnlyExport),
      required: option.value === "core",
      value: option.value === "core" ? null : option.value,
    }));

  const scoreRows: ExportFieldGroupRow[] = [
    {
      key: "score_core",
      label: SCORE_EXPORT_CORE_FIELD_GROUP_OPTION.label,
      columns: SCORE_EXPORT_CORE_FIELD_GROUP_OPTION.description,
      required: true,
      value: null,
    },
    ...SCORE_EXPORT_FIELD_GROUP_OPTIONS.map((option) => ({
      key: option.value,
      label: option.label,
      columns: option.description,
      required: false,
      value: option.value,
    })),
  ];

  return (
    <>
      {includesLegacyExport ? (
        <BlobStorageSettingsCard
          title="Trace fields"
          description="Trace columns written with this export source."
        >
          <ExportFieldGroupTable
            rows={traceRows}
            selected={selected}
            onToggle={onToggle}
          />
          <div className="px-4 py-3">
            <Banner variant="warning">
              Trace field groups can only be set here. The public API
              doesn&apos;t show them, and updating field groups through the API
              keeps this selection.
            </Banner>
          </div>
        </BlobStorageSettingsCard>
      ) : null}
      <BlobStorageSettingsCard
        title="Observation fields"
        description={fieldGroupsDescription(
          includesLegacyExport,
          isLegacyOnlyExport,
        )}
      >
        <ExportFieldGroupTable
          rows={observationRows}
          selected={selected}
          onToggle={onToggle}
        />
        {errors.exportFieldGroups ? (
          <div
            id="blob-storage-exportFieldGroups"
            tabIndex={-1}
            aria-invalid="true"
            className="px-4 py-3"
          >
            <FormError message={errors.exportFieldGroups} />
          </div>
        ) : null}
      </BlobStorageSettingsCard>
      <BlobStorageSettingsCard
        title="Score fields"
        description="Score columns included in every export. Core score columns are always exported."
      >
        <ExportFieldGroupTable
          rows={scoreRows}
          selected={selected}
          onToggle={onToggle}
        />
      </BlobStorageSettingsCard>
    </>
  );
};
