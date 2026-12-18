import { useMemo } from "react";

import { api } from "@/src/utils/api";

type UsePromptMetricsParams = {
  projectId: string;
  promptNames: string[];
  enabled: boolean;
};

export function usePromptMetrics({
  projectId,
  promptNames,
  enabled,
}: UsePromptMetricsParams) {
  const timeWindow = useMemo(() => {
    const today = new Date();

    const fromTimestamp = new Date(today);
    fromTimestamp.setDate(fromTimestamp.getDate() - 7);
    fromTimestamp.setHours(0, 0, 0, 0);

    return { fromTimestamp, toTimestamp: today };
  }, []);

  return api.prompts.metrics.useQuery(
    {
      projectId,
      promptNames,
      ...timeWindow,
    },
    {
      enabled: Boolean(projectId) && enabled,
      meta: { silentAllErrors: true },
      trpc: {
        context: {
          skipBatch: true,
        },
      },
    },
  );
}
