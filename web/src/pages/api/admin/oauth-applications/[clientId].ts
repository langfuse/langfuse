import { type NextApiRequest, type NextApiResponse } from "next";

import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import { AdminApiAuthService } from "@/src/ee/features/admin-api/server/adminApiAuth";
import { isOAuthServerEnabled } from "@/src/features/oauth/server/config";

/** Deletes an OAuth application together with its grants, codes and tokens. */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (req.method !== "DELETE") {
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
  const [deleted] = await prisma.$transaction([
    prisma.oAuthApplication.deleteMany({ where: { clientId } }),
    prisma.oidcProviderRecord.deleteMany({
      where: { payload: { path: ["clientId"], equals: clientId } },
    }),
    prisma.oAuthGrantProject.deleteMany({ where: { clientId } }),
  ]);
  if (deleted.count === 0) {
    res.status(404).json({ error: "OAuth application not found" });
    return;
  }
  logger.info("OAuth application deleted", { clientId });
  res.status(200).json({ deleted: true });
}
