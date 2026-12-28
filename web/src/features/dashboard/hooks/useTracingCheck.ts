import { useEffect, useRef } from "react";

import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { api } from "@/src/utils/api";

/** Whether the project has received traces; reported to analytics once known. */
export function useTracingCheck(projectId: string) {
  const capture = usePostHogClientCapture();
  const { data: hasTracingConfigured, isLoading: isTracingCheckLoading } =
    api.traces.hasTracingConfigured.useQuery(
      { projectId },
      {
        enabled: Boolean(projectId),
        meta: { silentAllErrors: true },
        trpc: {
          context: {
            skipBatch: true,
          },
        },
      },
    );
  const tracingCheckCaptured = useRef(false);
  useEffect(() => {
    if (hasTracingConfigured !== undefined && !tracingCheckCaptured.current) {
      capture("onboarding:tracing_check_active", {
        active: hasTracingConfigured,
      });
      tracingCheckCaptured.current = true;
    }
  }, [hasTracingConfigured, capture]);

  return { hasTracingConfigured, isTracingCheckLoading };
}
