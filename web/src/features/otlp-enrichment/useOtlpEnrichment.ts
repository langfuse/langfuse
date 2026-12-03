import { type Status } from "@/src/components/ui/StatusBadge/StatusBadge";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";

export function getOtlpEnrichmentStatus(
  config: { enabled: boolean; lastError: string | null } | null,
): Status {
  if (config?.lastError) return "error";
  return config?.enabled ? "active" : "inactive";
}

export function useOtlpEnrichment(
  projectId: string,
  meta?: Record<string, unknown>,
) {
  const hasAccess = useHasProjectAccess({
    projectId,
    scope: "integrations:CRUD",
  });

  const enabledQuery = api.otlpEnrichment.isEnabled.useQuery(
    { projectId },
    { enabled: Boolean(projectId), meta },
  );
  const featureEnabled = enabledQuery.data?.enabled === true;

  const query = api.otlpEnrichment.get.useQuery(
    { projectId },
    { enabled: hasAccess && featureEnabled, meta },
  );
  const status =
    query.isLoading || !hasAccess || !featureEnabled
      ? undefined
      : getOtlpEnrichmentStatus(query.data?.config ?? null);
  const isConfigured = Boolean(query.data?.config);
  return {
    hasAccess,
    featureEnabled,
    featurePending: enabledQuery.isLoading,
    query,
    status,
    isConfigured,
  };
}
