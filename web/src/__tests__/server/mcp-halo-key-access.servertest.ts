import { randomUUID } from "node:crypto";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgMembership } from "@langfuse/shared/memberships";
import {
  createApiKey,
  createBasicAuthHeader,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { authenticator } from "@/src/features/apiKey/authenticator";
import { startHaloTurn } from "@/src/features/mcp/server/halo/haloRuns";

it("lets only a key with Halo's unattended permissions start Halo as its creator", async () => {
  const { orgId, projectId } = await createOrgProjectAndApiKey();
  await prisma.organization.update({
    where: { id: orgId },
    data: { aiFeaturesEnabled: true },
  });
  const owner = await prisma.user.create({
    data: { email: `halo-mcp-${randomUUID()}@example.com` },
  });
  await createOrgMembership(prisma, { orgId, userId: owner.id, role: "OWNER" });

  const startAs = async (role: "APPLICATION" | "LEGACY_PROJECT_API_KEY") => {
    const key = await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(projectId),
      role: SystemRoleId(role),
      createdBy: UserId(owner.id),
    });
    const authenticated = await authenticator.authenticate({
      headers: {
        authorization: createBasicAuthHeader(key.publicKey, key.secretKey),
      },
    });
    if (!authenticated.success) throw authenticated.error;
    const { id: apiKeyId } = await prisma.apiKey.findUniqueOrThrow({
      where: { publicKey: key.publicKey },
      select: { id: true },
    });
    return startHaloTurn({
      context: {
        projectId,
        orgId,
        apiKeyId,
        publicKey: key.publicKey,
        plan: "oss",
        rateLimitOverrides: [],
        accessAuditLogEnabled: false,
        auth: authenticated.context,
      },
      prompt: "Which traces failed yesterday?",
    }).then(
      () => "started",
      (error: Error) => error.message,
    );
  };

  expect(await startAs("APPLICATION")).toContain(
    "permissions this API key lacks",
  );
  expect(await startAs("LEGACY_PROJECT_API_KEY")).not.toContain(
    "permissions this API key lacks",
  );
});
