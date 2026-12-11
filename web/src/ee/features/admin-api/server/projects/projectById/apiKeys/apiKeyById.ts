import { type NextApiRequest, type NextApiResponse } from "next";
import { BaseError } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import { z } from "zod";

import { deleteApiKey } from "@/src/features/apiKey/apiKeyService";
import { type ServiceContext } from "@/src/features/context/service";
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

/** handleDeleteApiKey deletes a project's API key as the caller */
export async function handleDeleteApiKey(
  req: NextApiRequest,
  res: NextApiResponse,
  projectId: string,
  apiKeyId: string,
  ctx: ServiceContext,
) {
  try {
    await deleteApiKey({ ctx, input: { id: apiKeyId, owner: { projectId } } });
  } catch (error) {
    if (!(error instanceof BaseError) || error.httpCode >= 500) throw error;
    return writeProjectError(res, error);
  }

  logger.info(
    `Deleted API key ${apiKeyId} for project ${projectId} via public API`,
  );

  return res.status(200).json({ success: true });
}
