import { useHasEntitlement } from "@/src/features/entitlements/hooks";
import { api } from "@/src/utils/api";

function getUnavailableReason(params: {
  hasEntitlement: boolean;
  deploymentHasRole: boolean | undefined;
}): string | null {
  if (!params.hasEntitlement) {
    return "IAM role auth is available on the Enterprise plan. Upgrade to use it.";
  }
  if (params.deploymentHasRole === false) {
    return "IAM role auth needs a cross-account role on this deployment. Set LANGFUSE_CROSS_ACCOUNT_ROLE_ARN to enable it.";
  }
  return null;
}

/**
 * Whether an AI Gateway Bedrock form can offer IAM role auth. The option is
 * always shown; `unavailableReason` explains why it is disabled. While the
 * deployment's role is loading, the option is disabled without a reason.
 */
export function useGatewayBedrockIamRoleAuth(params: {
  organizationId: string;
  enabled: boolean;
}) {
  const hasEntitlement = useHasEntitlement("bedrock-iam-role-auth");
  const query = api.aiGateway.bedrockIamRoleAuth.useQuery(
    { orgId: params.organizationId },
    { enabled: params.enabled && hasEntitlement },
  );
  const crossAccountRoleArn = query.data?.crossAccountRoleArn ?? null;

  return {
    crossAccountRoleArn,
    isAvailable: crossAccountRoleArn !== null,
    unavailableReason: getUnavailableReason({
      hasEntitlement,
      deploymentHasRole: query.data ? crossAccountRoleArn !== null : undefined,
    }),
  };
}
