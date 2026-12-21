import { type NextApiRequest, type NextApiResponse } from "next";
import { logger } from "@langfuse/shared/src/server";
import { z } from "zod";

import { deleteApiKeys } from "@/src/features/apiKeys/server/apiKeyService";
import { withPrisma } from "@/src/features/context/withPrisma";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";

export const validateQueryParams = (
  query: unknown,
): { projectId: string; apiKeyId: string } | null => {
  const inputQuerySchema = z.object({
    projectId: z.string(),
    apiKeyId: z.string(),
  });
  const validation = inputQuerySchema.safeParse(query);
  if (!validation.success) {
    return null;
  }
  return validation.data;
};

/** handleDeleteApiKey revokes a project key and records the authenticating actor. */
export async function handleDeleteApiKey(
  req: NextApiRequest,
  res: NextApiResponse,
  projectId: string,
  apiKeyId: string,
  ctx: AuthorizationContext,
) {
  const [deleted] = await deleteApiKeys({
    ctx: withPrisma(ctx),
    input: {
      id: apiKeyId,
      isInAppAgentKey: false,
      projectId,
    },
  });

  if (!deleted) {
    return res.status(404).json({ message: "API key not found" });
  }

  logger.info(
    `Deleted API key ${apiKeyId} for project ${projectId} via public API`,
  );

  return res.status(200).json({ success: true });
}
