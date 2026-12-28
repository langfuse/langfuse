import { useLangfuseV4WriteMode } from "@/src/features/organizations/hooks";
import { api } from "@/src/utils/api";

/**
 * Trace and session rules only evaluate traffic written directly to the events
 * table. In `dual` mode, delayed traffic (the ingestion API, and older SDKs
 * unless OTel writes are direct) is never scored. Web cannot read the OTel
 * write setting, so this checks the project's recent ingestion instead.
 */
export function useHasRecentDelayedTraceTraffic({
  projectId,
  enabled,
}: {
  projectId: string;
  enabled: boolean;
}) {
  const isDualWriteMode = useLangfuseV4WriteMode() === "dual";
  const shouldCheck = enabled && isDualWriteMode;
  const sdkUsage = api.v4Transition.sdkUsageSummary.useQuery(
    { projectId },
    {
      enabled: shouldCheck,
      refetchOnWindowFocus: false,
      meta: { silentAllErrors: true },
      trpc: { context: { skipBatch: true } },
    },
  );
  return (
    shouldCheck &&
    (sdkUsage.data?.sdkUsageSeries.some(
      (series) => series.deliveryMode === "delayed",
    ) ??
      false)
  );
}
