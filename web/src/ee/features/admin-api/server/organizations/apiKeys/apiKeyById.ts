import { type NextApiRequest, type NextApiResponse } from "next";
import { BaseError } from "@langfuse/shared";
import { logger } from "@langfuse/shared/src/server";
import { z } from "zod";

import { deleteApiKey } from "@/src/features/apiKey/apiKeyService";
import { withPrisma } from "@/src/features/context/withPrisma";
import { adminContext } from "@/src/features/auth/policy/contextResolver";
import { writeOrgError } from "@/src/features/public-api/server/writeError";

export const validateQueryParams = (
  query: unknown,
): { organizationId: string; apiKeyId: string } | null => {
  const inputQuerySchema = z.object({
    organizationId: z.string(),
    apiKeyId: z.string(),
  });
  const validation = inputQuerySchema.safeParse(query);
  if (!validation.success) {
    return null;
  }
  return validation.data;
};

/** handleDeleteApiKey deletes an organization's API key as the instance admin */
export async function handleDeleteApiKey(
  req: NextApiRequest,
  res: NextApiResponse,
  organizationId: string,
  apiKeyId: string,
) {
  try {
    await deleteApiKey({
      ctx: withPrisma(adminContext()),
      input: { id: apiKeyId, owner: { orgId: organizationId } },
    });
  } catch (error) {
    if (!(error instanceof BaseError) || error.httpCode >= 500) throw error;
    return writeOrgError(res, error);
  }

  logger.info(
    `Deleted API key ${apiKeyId} for organization ${organizationId} via admin API`,
  );

  return res.status(200).json({ success: true });
}
