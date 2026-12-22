import { type NextApiRequest, type NextApiResponse } from "next";
import { logger } from "@langfuse/shared/src/server";
import { z } from "zod";

import { deleteApiKeys } from "@/src/features/apiKeys/server/fns/deleteApiKeys";
import { withPrisma } from "@/src/features/context/withPrisma";
import { adminContext } from "@/src/features/auth/policy/contextResolver";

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

export async function handleDeleteApiKey(
  req: NextApiRequest,
  res: NextApiResponse,
  organizationId: string,
  apiKeyId: string,
) {
  const [deleted] = await deleteApiKeys({
    ctx: withPrisma(adminContext()),
    input: {
      id: apiKeyId,
      isInAppAgentKey: false,
      orgId: organizationId,
      scope: "ORGANIZATION",
    },
  });

  if (!deleted) {
    return res.status(404).json({ error: "API key not found" });
  }

  logger.info(
    `Deleted API key ${apiKeyId} for organization ${organizationId} via admin API`,
  );

  return res.status(200).json({ success: true });
}
