import { api } from "@/src/utils/api";

/** Whether the organization can use ingestion limits. False while loading. */
export function useIngestionLimitsEnabled(orgId: string | undefined): boolean {
  const { data } = api.ingestionLimits.isEnabled.useQuery(
    { orgId: orgId ?? "" },
    {
      enabled: Boolean(orgId),
      staleTime: Infinity,
      throwOnError: false,
      meta: { silentAllErrors: true },
    },
  );
  return data === true;
}
