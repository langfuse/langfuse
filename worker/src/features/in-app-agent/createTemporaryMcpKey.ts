import type { Prisma } from "@langfuse/shared/src/db";
import { createApiKey } from "@langfuse/shared/src/server/auth/apiKeys";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";

export function createTemporaryMcpKey(
  tx: Prisma.TransactionClient,
  options: {
    orgId: string;
    projectId: string;
    userId: string | null;
    name: string;
    expiresAt: Date;
  },
) {
  return createApiKey(tx, {
    tenant: OrganizationId(options.orgId),
    scope: ProjectId(options.projectId),
    role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
    createdBy: options.userId === null ? "system" : UserId(options.userId),
    name: options.name,
    expiresAt: options.expiresAt,
    isInAppAgentKey: true,
  });
}
