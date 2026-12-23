import { type NextApiRequest, type NextApiResponse } from "next";
import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { z } from "zod";
import { createApiKey } from "@/src/features/apiKeys/server/createApiKey";
import { type ServerContext } from "@/src/features/context/server";
import {
  projectApiKeyCreationSchema,
  apiKeyToResponse,
  predefinedKeysPairMessage,
} from "@/src/ee/features/admin-api/server/apiKeys";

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
      roleAssignments: { select: { systemRole: true } },
    },
    orderBy: {
      createdAt: "asc",
    },
  });

  return res.status(200).json({ apiKeys: apiKeys.map(apiKeyToResponse) });
}

/** handleCreateApiKey provisions a project key as the caller. */
export async function handleCreateApiKey(
  req: NextApiRequest,
  res: NextApiResponse,
  projectId: string,
  orgId: string,
  ctx: ServerContext,
) {
  const validationResult = projectApiKeyCreationSchema.safeParse(req.body);

  if (!validationResult.success) {
    return res.status(400).json({
      message: invalidBodyMessage(validationResult.error),
      details: z.formatError(validationResult.error),
    });
  }

  const { name, expiresAt, role, publicKey, secretKey } = validationResult.data;

  try {
    const apiKeyMeta = await createApiKey({
      ctx,
      input: {
        scope: "PROJECT",
        orgId,
        projectId,
        role,
        name,
        expiresAt,
        predefinedKeys: toPredefinedKeys(publicKey, secretKey),
      },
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

/** invalidBodyMessage keeps the predefined key pairing explanation as the top-level message */
function invalidBodyMessage(error: z.ZodError) {
  const pairing = error.issues.find(
    (issue) => issue.message === predefinedKeysPairMessage,
  );
  return pairing?.message ?? "Invalid request body";
}

/** toPredefinedKeys pairs caller-supplied key material, or leaves it to be generated */
function toPredefinedKeys(publicKey?: string, secretKey?: string) {
  if (!publicKey || !secretKey) return undefined;
  return { publicKey, secretKey };
}
