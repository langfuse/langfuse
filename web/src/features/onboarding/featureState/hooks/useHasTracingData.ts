import { useQueryProject } from "@/src/features/projects/hooks";
import { api } from "@/src/utils/api";
import { featureCheckQueryOptions } from "../fns/featureCheckQueryOptions";
import type { TracingCheckResult } from "../types";

/** Whether the project has traces: the tracing pages' check and cache entry, asked when the page opens and on return to the tab, never on an interval. Until it answers, the sign-in session's answer stands. */
export function useHasTracingData(
  projectId: string,
): TracingCheckResult & { retry: () => void } {
  const { project } = useQueryProject();
  const query = api.traces.hasTracingConfigured.useQuery(
    { projectId },
    {
      ...featureCheckQueryOptions({
        isEnabled: !!projectId,
        shouldPoll: false,
      }),
      // the sign-in session already knowing the project has traces costs no call
      initialData: project?.hasTraces ? true : undefined,
      staleTime: project?.hasTraces ? Infinity : 0,
      // its "no" stands until the check answers, kept out of the cache the tracing pages share
      placeholderData: project?.hasTraces === false ? false : undefined,
    },
  );
  return {
    answer: query.data,
    isError: query.isError,
    isFromSession: query.isPlaceholderData,
    retry: () => {
      query.refetch();
    },
  };
}
