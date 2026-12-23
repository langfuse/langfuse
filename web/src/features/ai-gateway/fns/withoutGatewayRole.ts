import { type SystemRole } from "@langfuse/shared/src/db";

import {
  GATEWAY_ROLE,
  SEPARATE_GATEWAY_API_KEYS,
} from "@/src/features/ai-gateway/constants/gatewayApiKeySeparation";

/** withoutGatewayRole drops the gateway role from the roles offered when creating an organization API key. */
export function withoutGatewayRole(roles: SystemRole[]): SystemRole[] {
  if (!SEPARATE_GATEWAY_API_KEYS) return roles;
  return roles.filter((role) => role !== GATEWAY_ROLE);
}
