import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import { invalidateGatewayResolveCacheForApiKey } from "@/src/features/ai-gateway/server/resolve/gatewayResolveCache";
import { isOAuthServerEnabled } from "@/src/features/oauth/server/config";

const UpdateApplicationSchema = z.object({ firstParty: z.boolean() });

/**
 * PATCH marks or unmarks an application as first-party. DELETE removes it
 * together with its grants, codes and tokens.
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
    const parsed = UpdateApplicationSchema.safeParse(req.body);
    if (!parsed.success) {
      res
        .status(400)
        .json({ error: "Invalid request", details: parsed.error.issues });
      return;
    }
    const firstParty = parsed.data.firstParty;
    const updated = await prisma.oAuthApplication.updateMany({
      where: { clientId },
      data: { isFirstParty: firstParty },
    });
    if (updated.count === 0) {
      res.status(404).json({ error: "OAuth application not found" });
      return;
    }
    logger.info("OAuth application first-party flag changed", {
      clientId,
      firstParty,
    });
    res.status(200).json({ clientId, firstParty });
    return;
  }

  const ofClient = { payload: { path: ["clientId"], equals: clientId } };
  const accessTokens = await prisma.oidcProviderRecord.findMany({
    where: { model: "AccessToken", ...ofClient },
    select: { id: true },
  });
  const [deleted] = await prisma.$transaction([
    prisma.oAuthApplication.deleteMany({ where: { clientId } }),
    prisma.oidcProviderRecord.deleteMany({ where: ofClient }),
    prisma.oAuthGrantOrganization.deleteMany({ where: { clientId } }),
  ]);
  // The gateway would otherwise keep accepting them until its cache expires.
  await Promise.all(
    accessTokens.map(({ id }) => invalidateGatewayResolveCacheForApiKey(id)),
  );
  if (deleted.count === 0) {
    res.status(404).json({ error: "OAuth application not found" });
    return;
  }
  logger.info("OAuth application deleted", { clientId });
  res.status(200).json({ deleted: true });
}
