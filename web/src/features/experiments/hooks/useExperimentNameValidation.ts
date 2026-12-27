import { api } from "@/src/utils/api";
import { useUniqueNameValidation } from "@/src/hooks/useUniqueNameValidation";
import { type UseFormReturn } from "react-hook-form";
import { useMemo } from "react";

type ExperimentNameValidationProps = {
  projectId: string;
  datasetId: string;
  form: UseFormReturn<any>;
  enabled?: boolean;
};

export function useExperimentNameValidation({
  projectId,
  datasetId,
  form,
  enabled = true,
}: ExperimentNameValidationProps) {
  const runNamesByDatasetId = api.datasets.baseRunDataByDatasetId.useQuery(
    { projectId, datasetId },
    { enabled: enabled && Boolean(datasetId) },
  );

  const allExperimentNames = useMemo(() => {
    return (
      runNamesByDatasetId.data?.map((experiment) => ({
        value: experiment.name,
      })) ?? []
    );
  }, [runNamesByDatasetId.data]);

  useUniqueNameValidation({
    currentName: form.watch("name"),
    allNames: allExperimentNames,
    form,
    errorMessage: "Experiment name already exists for this dataset.",
    enabled,
  });
}
