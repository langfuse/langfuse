import { FilterInput } from "@/src/components/design-system/FilterInput/FilterInput";
import { useMemo, type ComponentProps } from "react";
import { singleFilter } from "@langfuse/shared";
import { type FilterBuilderColumn } from "@/src/components/design-system/ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";
import { openAIFeaturesSettings } from "@/src/features/organizations/components/AIFeaturesDisabledNotice";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { useQueryProject } from "@/src/features/projects/hooks";
import { useFilterBuilderAnalytics } from "@/src/features/filters/hooks/useFilterBuilderAnalytics";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { api, reportNonTrpcError } from "@/src/utils/api";
import { getFilterSummaryTokens } from "./FilterSummary";

type ToolbarColumn = FilterBuilderColumn & {
  alert?: FilterBuilderColumn["notice"];
};

export function ToolbarFilterBuilder({
  columns,
  tableName,
  isV4,
  filterWithAI,
  ...props
}: Pick<ComponentProps<typeof FilterInput>, "value" | "onChange"> & {
  columns: ToolbarColumn[];
  tableName: string;
  isV4: boolean;
  filterWithAI?: boolean;
}) {
  const onAnalyticsEvent = useFilterBuilderAnalytics(tableName, isV4);
  const { isLangfuseCloud } = useLangfuseCloudRegion();

  const projectId = useProjectIdFromURL();
  const { organization } = useQueryProject();
  const { mutateAsync } =
    api.naturalLanguageFilters.createCompletion.useMutation();

  const aiFilterGeneration = useMemo<
    ComponentProps<typeof FilterInput>["aiFilterGeneration"]
  >(() => {
    if (!filterWithAI || !isLangfuseCloud) return false;
    if (organization?.aiFeaturesEnabled) {
      return {
        status: "enabled",
        disabled: !projectId,
        generate: async (prompt) => {
          if (!projectId) return [];
          try {
            const result = await mutateAsync({ projectId, prompt });
            return Array.isArray(result?.filters)
              ? result.filters.flatMap((filter) => {
                  const parsed = singleFilter.safeParse(filter);
                  return parsed.success ? [parsed.data] : [];
                })
              : [];
          } catch (error) {
            reportNonTrpcError(error, "ai-filters");
            throw error;
          }
        },
      };
    }
    const organizationId = organization?.id;
    return {
      status: "disabled",
      onOpenSettings: organizationId
        ? () => openAIFeaturesSettings(organizationId)
        : undefined,
    };
  }, [
    filterWithAI,
    isLangfuseCloud,
    organization?.aiFeaturesEnabled,
    organization?.id,
    projectId,
    mutateAsync,
  ]);

  return (
    <FilterInput
      {...props}
      columns={columns.map(({ alert, ...column }) => ({
        ...column,
        notice: alert ?? column.notice,
      }))}

      onAnalyticsEvent={onAnalyticsEvent}
      aiFilterGeneration={aiFilterGeneration}

      summary={getFilterSummaryTokens(props.value)}
      responsiveSummary
    />
  );
}
