import { getBlobStorageStatus } from "@/src/features/blobstorage-integration/useBlobStorageIntegration";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";
import { api } from "@/src/utils/api";

/** Shared by the audit log export page and its card on the audit logs page. */
export function useAuditLogExport(orgId: string) {
  const hasAccess = useHasOrganizationAccess({
    organizationId: orgId,
    scope: "orgAuditLogExport:CRUD",
  });
  const query = api.auditLogExport.get.useQuery(
    { orgId },
    {
      // Not gated on the entitlements: after a downgrade the page still shows
      // why the export stopped and lets the user delete it.
      enabled: hasAccess,
      refetchOnWindowFocus: false,
      // Poll while an export is in flight so the status moves on by itself.
      refetchInterval: (q) => {
        const status = getBlobStorageStatus(q.state.data?.config ?? null);
        return status === "running" || status === "queued" ? 5_000 : false;
      },
    },
  );
  const config = query.data?.config ?? null;
  const status = hasAccess ? getBlobStorageStatus(config) : undefined;

  return { hasAccess, query, config, status };
}
