import { singleFilter } from "@langfuse/shared";
import { type ComponentProps } from "react";
import { type FilterInput } from "@/src/components/design-system/fields/FilterInput/FilterInput";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { useQueryProject } from "@/src/features/projects/hooks";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { api, reportNonTrpcError } from "@/src/utils/api";

function openAIFeaturesSettings(organizationId: string) {
  window.open(
    `/organization/${organizationId}/settings`,
    "_blank",
    "noopener,noreferrer",
  );
}

export function useToolbarAiFilterGeneration(
  filterWithAI: boolean | undefined,
): ComponentProps<typeof FilterInput>["aiFilterGeneration"] {
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const projectId = useProjectIdFromURL();
  const { organization } = useQueryProject();
  const { mutateAsync } =
    api.naturalLanguageFilters.createCompletion.useMutation();

  if (!filterWithAI || !isLangfuseCloud) return undefined;
  if (!organization?.aiFeaturesEnabled) {
    const organizationId = organization?.id;
    return {
      status: "disabled",
      onOpenSettings: organizationId
        ? () => openAIFeaturesSettings(organizationId)
        : undefined,
    };
  }

  return {
    status: "enabled",
    disabled: !projectId,
    generate: async (prompt) => {
      if (!projectId) return [];
      try {
        const result = await mutateAsync({ projectId, prompt });
        if (!Array.isArray(result?.filters)) return [];
        return result.filters.flatMap((filter) => {
          const parsed = singleFilter.safeParse(filter);
          return parsed.success ? [parsed.data] : [];
        });
      } catch (error) {
        reportNonTrpcError(error, "ai-filters");
        throw error;
      }
    },
  };
}
