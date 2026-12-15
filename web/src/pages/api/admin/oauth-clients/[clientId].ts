import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import { isOAuthServerEnabled } from "@/src/features/oauth/server/config";
import { revokeGrant } from "@/src/features/oauth/server/grants";

const UpdateClientSchema = z.object({ verified: z.boolean() });

const ADMIN_API_KEY_ACTOR = "ADMIN_API_KEY";

/**
 * PATCH marks or unmarks a client registered by an admin as verified. DELETE
 * removes a client together with its grants and tokens.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "DELETE" && req.method !== "PATCH") {
    res.status(405).json({ error: "Method Not Allowed" });
    return;
  }
  if (
    !AdminApiAuthService.handleAdminAuth(req, res, {
      isAllowedOnLangfuseCloud: true,
    })
  ) {
    return;
  }
  if (!isOAuthServerEnabled()) {
    res.status(404).json({ error: "The OAuth server is not enabled" });
    return;
  }

  const clientId = String(req.query.clientId);
  if (req.method === "PATCH") {
    const parsed = UpdateClientSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: "Invalid request", details: parsed.error.issues });
      return;
    }
    // A document-identified client names itself, so it is never verified.
    const { count } = await prisma.oAuthClient.updateMany({
      where: { clientId, registration: "ADMIN" },
      data: { isVerified: parsed.data.verified },
    });
    if (count === 0) {
      res.status(404).json({ error: "OAuth client not found" });
      return;
    }
    logger.info("OAuth client verification changed", {
      clientId,
      verified: parsed.data.verified,
    });
    res.status(200).json({ clientId, verified: parsed.data.verified });
    return;
  }

  const client = await prisma.oAuthClient.findUnique({
    where: { clientId },
    select: { id: true, grants: { select: { id: true } } },
  });
  if (!client) {
    res.status(404).json({ error: "OAuth client not found" });
    return;
  }
  for (const grant of client.grants) {
    await revokeGrant(grant.id, { apiKeyId: ADMIN_API_KEY_ACTOR });
  }
  await prisma.oAuthClient.deleteMany({ where: { id: client.id } });
  logger.info("OAuth client deleted", { clientId });
  res.status(200).json({ deleted: true });
}
