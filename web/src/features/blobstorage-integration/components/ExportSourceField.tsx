/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
// Export source form field of the blob storage integration settings.

import { useWatch } from "react-hook-form";
import { Info, SquareArrowOutUpRight } from "@langfuse/icons";
import { Banner } from "@/src/components/design-system/Banner/Banner";
import { SelectInput } from "@/src/components/design-system/fields/SelectInput/SelectInput";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/src/components/ui/form";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/src/components/ui/tooltip";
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
import { type BlobStorageFormControl } from "@/src/features/blobstorage-integration/components/formValues";

// Export source selector plus the blocked-save alert for a persisted source
// that is no longer selectable on this deployment.
export const ExportSourceField = ({
  control,
  persistedExportSource,
  exportSourceCtx,
}: {
  control: BlobStorageFormControl;
  persistedExportSource: AnalyticsIntegrationExportSource | null | undefined;
  exportSourceCtx: ExportSourceContext;
}) => {
  const watchedExportSource = useWatch({ control, name: "exportSource" });
  const exportSourceOptions = getExportSourceOptions(
    persistedExportSource,
    exportSourceCtx,
  );
  // No decision to make → no selector. Only the degenerate single-option
  // state (stale persisted source) stays visible, locked, so the
  // unavailable-source alert below has something to refer to.
  const hideExportSource = shouldHideExportSourceSelector(exportSourceOptions);
  const exportSourceLocked = exportSourceOptions.length === 1;
  const watchedValidation =
    watchedExportSource != null
      ? validateExportSource(watchedExportSource, exportSourceCtx)
      : ({ ok: true } as const);

  return (
    <>
      {!hideExportSource && (
        <FormField
          control={control}
          name="exportSource"
          render={({ field }) => (
            <FormItem>
              <FormLabel className="flex items-center gap-1.5 pt-2">
                Export Source
                <Tooltip>
                  <TooltipTrigger>
                    <Info size="base" color="muted" />
                  </TooltipTrigger>
                  <TooltipContent
                    side="bottom"
                    className="max-w-[350px] space-y-2 p-3"
                  >
                    {exportSourceOptions.map((option) => (
                      <div key={option.value} className="space-y-0.5">
                        <div className="font-bold">{option.label}</div>
                        <div className="text-muted-foreground text-xs">
                          {option.description}
                        </div>
                      </div>
                    ))}
                    <div className="border-t pt-2">
                      <a
                        href="https://langfuse.com/docs/api-and-data-platform/features/export-to-blob-storage#upgrade-path"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-xs hover:underline"
                      >
                        For further information see
                        <SquareArrowOutUpRight size="sm" />
                      </a>
                    </div>
                  </TooltipContent>
                </Tooltip>
              </FormLabel>
              <FormControl>
                <SelectInput
                  onValueChange={field.onChange}
                  value={field.value}
                  disabled={exportSourceLocked}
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
              </FormControl>
              <FormDescription>
                Choose which data sources to export to blob storage. Scores are
                always included.
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />
      )}

      {!watchedValidation.ok && (
        <Banner
          variant="error"
          title="Saved export source is no longer available"
        >
          {/* Reason-specific body; texts live in the shared lookup. */}
          {getExportSourceUnavailableMessage(watchedValidation.reason)}
        </Banner>
      )}
    </>
  );
};
