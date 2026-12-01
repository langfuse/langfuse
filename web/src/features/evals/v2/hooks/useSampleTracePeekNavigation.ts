import { usePeekNavigation } from "@/src/components/table/peek/hooks/usePeekNavigation";
import type { SampleObservation } from "@/src/features/evals/v2/components/Evaluators/Testing/components/SampleObservationSelectorBase/SampleObservationSelectorBase";

/** Opens a sample's trace, or a test's execution trace, in the setup page's trace peek. */
export function useSampleTracePeekNavigation(projectId: string) {
  return usePeekNavigation({
    queryParams: ["observation", "display", "timestamp", "traceId"],
    tableName: "evaluators-v2",
    isV4: true,
    extractParamsValuesFromRow: (observation: SampleObservation) => ({
      observation: observation.id,
      traceId: observation.traceId ?? "",
      timestamp: observation.startTime.toISOString(),
    }),
    expandConfig: {
      basePath: `/project/${projectId}/traces`,
      reader: "trace",
    },
  });
}
