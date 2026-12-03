import { type NextApiRequest, type NextApiResponse } from "next";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { z } from "zod";
import { createApiKey } from "@langfuse/shared/src/server/auth/apiKeys";
import {
  ApiKeyId,
  OrganizationId,
  ProjectId,
  SystemRoleId,
} from "@langfuse/shared/rbac";
import {
  projectApiKeyCreationSchema,
  apiKeyToResponse,
} from "@/src/ee/features/admin-api/server/apiKeys";
import { apiKeyRoleAssignmentsSelect } from "@/src/features/public-api/server/apiKeyRole";

export const validateQueryAndExtractId = (query: unknown): string | null => {
  const inputQuerySchema = z.object({
    projectId: z.string(),
  });
  const validation = inputQuerySchema.safeParse(query);
  if (!validation.success) {
    return null;
  }
  return validation.data.projectId;
};

export async function handleGetApiKeys(
  req: NextApiRequest,
  res: NextApiResponse,
  projectId: string,
) {
  const apiKeys = await prisma.apiKey.findMany({
    where: {
      projectId,
      scope: "PROJECT",
      isInAppAgentKey: false,
    },
    select: {
      id: true,
      createdAt: true,
      expiresAt: true,
      lastUsedAt: true,
      note: true,
      publicKey: true,
      displaySecretKey: true,
      roleAssignments: apiKeyRoleAssignmentsSelect(),
    },
    orderBy: {
      createdAt: "asc",
    },
  });

  return res.status(200).json({
    apiKeys: apiKeys.map((apiKey) => apiKeyToResponse(apiKey, "project")),
  });
}

/** handleCreateApiKey provisions a project key and records its audit event. */
export async function handleCreateApiKey(
  req: NextApiRequest,
  res: NextApiResponse,
  projectId: string,
  orgId: string,
  createdByApiKeyId?: string,
) {
  const validationResult = projectApiKeyCreationSchema.safeParse(req.body);

  if (!validationResult.success) {
    return res.status(400).json({
      message: "Invalid request body",
      details: z.formatError(validationResult.error),
    });
  }

  const { name, expiresAt, role, publicKey, secretKey } = validationResult.data;

  if (publicKey || secretKey) {
    if (!publicKey || !secretKey) {
      return res.status(400).json({
        message:
          "Both publicKey and secretKey must be provided together when specifying predefined keys",
      });
    }

    if (!publicKey.startsWith("pk-lf-")) {
      return res.status(400).json({
        message: "publicKey must start with 'pk-lf-'",
      });
    }

    if (!secretKey.startsWith("sk-lf-")) {
      return res.status(400).json({
        message: "secretKey must start with 'sk-lf-'",
      });
    }
  }

  if (!createdByApiKeyId) {
    return res.status(400).json({
      message: "Missing authenticating API key",
    });
  }

  try {
    const apiKeyMeta = await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(projectId),
      role: SystemRoleId(role),
      createdBy: ApiKeyId(createdByApiKeyId),
      name,
      expiresAt,
      predefinedKeys:
        publicKey && secretKey ? { publicKey, secretKey } : undefined,
    });

    await auditLog({
      resourceType: "apiKey",
      resourceId: apiKeyMeta.id,
      action: "create",
      orgId: orgId,
      projectId: projectId,
      orgRole: "ADMIN",
      apiKeyId: createdByApiKeyId,
    });

    logger.info(
      `Created API key ${apiKeyMeta.id} for project ${projectId} via public API`,
    );

    return res.status(201).json({
      ...apiKeyMeta,
      name: apiKeyMeta.note,
      expiresAt: expiresAt ?? null,
      role,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes("Unique constraint") ||
        error.message.includes("unique constraint"))
    ) {
      return res.status(409).json({
        message:
          "API key with the provided publicKey or secretKey already exists",
      });
    }
    throw error;
  }
}
