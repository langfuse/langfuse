import { type NextApiRequest, type NextApiResponse } from "next";
import { BaseError, LangfuseNotFoundError } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import { z } from "zod";

import { deleteApiKey } from "@/src/features/apiKeys/server/apiKeyService";
import { type ServerContext } from "@/src/features/context/server";
import { writeProjectError } from "@/src/features/public-api/server/writeError";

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
  ctx: ServerContext,
) {
  try {
    await deleteApiKey({ ctx, input: { id: apiKeyId, projectId } });
  } catch (error) {
    if (error instanceof LangfuseNotFoundError) {
      return res.status(404).json({ message: "API key not found" });
    }
    if (!(error instanceof BaseError)) throw error;
    return writeProjectError(res, error);
  }

  logger.info(
    `Deleted API key ${apiKeyId} for project ${projectId} via public API`,
  );

  return res.status(200).json({ success: true });
}
