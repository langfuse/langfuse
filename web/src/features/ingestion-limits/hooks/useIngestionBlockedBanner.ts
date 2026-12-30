import { type IngestionBlockedBannerViewProps } from "@/src/features/ingestion-limits/components/presentation/IngestionBlockedBannerView";
import { useIngestionLimitsEnabled } from "@/src/features/ingestion-limits/hooks/useIngestionLimitsEnabled";
import { useQueryProject } from "@/src/features/projects/hooks";
import { api } from "@/src/utils/api";

const REFRESH_INTERVAL_MS = 60 * 1000;

/** Null unless a limit currently blocks ingestion into the viewed project. */
export function useIngestionBlockedBanner(): IngestionBlockedBannerViewProps | null {
  const { project, organization } = useQueryProject();
  const isEnabled = useIngestionLimitsEnabled(organization?.id);
  const { data: blockingLimit } = api.ingestionLimits.blockingLimit.useQuery(
    { projectId: project?.id ?? "" },
    {
      enabled: isEnabled && Boolean(project),
      staleTime: REFRESH_INTERVAL_MS,
      refetchInterval: REFRESH_INTERVAL_MS,
      throwOnError: false,
      trpc: { context: { skipBatch: true } },
      meta: { silentAllErrors: true },
    },
  );
  if (!project || !blockingLimit) return null;

  const { orgId, canManage, ...limit } = blockingLimit;
  const settingsHref =
    limit.managedBy === "organization"
      ? `/organization/${orgId}/settings/ingestion-limits`
      : `/project/${project.id}/settings`;

  return { ...limit, settingsHref: canManage ? settingsHref : null };
}
