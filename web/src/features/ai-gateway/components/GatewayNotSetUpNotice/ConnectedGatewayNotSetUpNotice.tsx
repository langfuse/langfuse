import { GatewayNotSetUpNotice } from "@/src/features/ai-gateway/components/GatewayNotSetUpNotice/GatewayNotSetUpNotice";
import { useRequestFeatureFromAdmins } from "@/src/features/feature-enablement-requests/hooks/useRequestFeatureFromAdmins";
import { useQueryOrganization } from "@/src/features/organizations/hooks";
import { useHasOrganizationAccess } from "@/src/features/rbac/utils/checkOrganizationAccess";

export function ConnectedGatewayNotSetUpNotice() {
  const organization = useQueryOrganization();
  const canManageGateway = useHasOrganizationAccess({
    organizationId: organization?.id,
    scope: "gateway:manage",
  });
  const canRequestSetup = !canManageGateway && Boolean(organization);
  const adminRequest = useRequestFeatureFromAdmins({
    organizationId: canRequestSetup ? organization?.id : undefined,
    feature: "aiGateway",
  });

  return (
    <GatewayNotSetUpNotice
      organizationName={organization?.name}
      onRequestSetup={canRequestSetup ? adminRequest.request : undefined}
      isRequestPending={adminRequest.isPending}
      isRequested={adminRequest.isRequested}
    />
  );
}
