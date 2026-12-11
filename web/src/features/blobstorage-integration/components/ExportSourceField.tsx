import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { ExportSourceHelp } from "@/src/features/analytics-integrations/components/ExportSourceHelp/ExportSourceHelp";
import {
  validateExportSource,
  type AnalyticsIntegrationExportSource,
  type ExportSourceContext,
} from "@langfuse/shared";
import {
  getExportSourceOptions,
  getExportSourceUnavailableMessage,
  shouldHideExportSourceSelector,
} from "@/src/features/analytics-integrations/exportSource";
import { BlobStorageFormField } from "@/src/features/blobstorage-integration/components/BlobStorageFormField";
import {
  type BlobStorageFieldChange,
  type BlobStorageFieldErrors,
  fieldControlProps,
  type BlobStorageFormValues,
} from "@/src/features/blobstorage-integration/components/formValues";

const EXPORT_SOURCE_DOCS =
  "https://langfuse.com/docs/api-and-data-platform/features/export-to-blob-storage#upgrade-path";

type ExportSourceFieldProps = {
  values: BlobStorageFormValues;
  errors: BlobStorageFieldErrors;
  persistedExportSource: AnalyticsIntegrationExportSource | null | undefined;
  exportSourceCtx: ExportSourceContext;
  onFieldChange: BlobStorageFieldChange;
};

export const ExportSourceField = ({
  values,
  errors,
  persistedExportSource,
  exportSourceCtx,
  onFieldChange,
}: ExportSourceFieldProps) => {
  const exportSourceOptions = getExportSourceOptions(
    persistedExportSource,
    exportSourceCtx,
  );
  const hideExportSource = shouldHideExportSourceSelector(exportSourceOptions);
  const exportSourceLocked = exportSourceOptions.length === 1;
  const watchedExportSource = values.exportSource;
  const watchedValidation =
    watchedExportSource != null
      ? validateExportSource(watchedExportSource, exportSourceCtx)
      : ({ ok: true } as const);

  return (
    <>
      {!hideExportSource && watchedExportSource != null ? (
        <ExportSourceHelp
          options={exportSourceOptions}
          docsHref={EXPORT_SOURCE_DOCS}
        >
          {({ getTriggerProps }) => (
            <BlobStorageFormField
              label="Export Source"
              sublabel="Choose which data sources to export to blob storage. Scores are always included."
              error={errors.exportSource}
              registerLabelTooltip={getTriggerProps}
            >
              <SelectInput
                {...fieldControlProps("exportSource", errors)}
                aria-label="Export Source"
                disabled={exportSourceLocked}
                onValueChange={(value) => onFieldChange("exportSource", value)}
                value={watchedExportSource}
                placeholder="Select data to export"
                options={exportSourceOptions.map((option) => {
                  if (option.unavailable) {
                    return {
                      value: option.value,
                      label: `${option.label} (not available on this deployment)`,
                      disabled: true as const,
                      disabledReason: "Not available on this deployment.",
                    };
                  }
                  return { value: option.value, label: option.label };
                })}
              />
            </BlobStorageFormField>
          )}
        </ExportSourceHelp>
      ) : null}

      {!watchedValidation.ok ? (
        <Banner
          variant="error"
          title="Saved export source is no longer available"
        >
          {getExportSourceUnavailableMessage(watchedValidation.reason)}
        </Banner>
      ) : null}
    </>
  );
};
