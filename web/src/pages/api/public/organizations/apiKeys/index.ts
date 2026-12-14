import { cors, runMiddleware } from "@/src/features/public-api/server/cors";
import { logger } from "@langfuse/shared/src/server";
import { handleGetApiKeys } from "@/src/ee/features/admin-api/server/organizations/apiKeys";
import { authenticateOrganizationApiRequest } from "@/src/features/public-api/server/authenticateOrganizationApiRequest";
import { type NextApiRequest, type NextApiResponse } from "next";
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  await runMiddleware(req, res, cors);

  if (req.method !== "GET") {
    logger.error(
      `Method not allowed for ${req.method} on /api/public/organizations/apiKeys`,
    );
    return res.status(405).json({
      error: "Method not allowed",
    });
  }

  const auth = await authenticateOrganizationApiRequest(
    req,
    res,
    "organization:CRUD_apiKeys",
  );
  if (!auth) return;

  // Route to the handler
  try {
    return await handleGetApiKeys(req, res, auth.scope.orgId);
  } catch (error) {
    logger.error(
      `Error handling organization API keys for ${req.method}`,
      error,
    );
    return res.status(500).json({
      error: "Internal server error",
    });
  }
}
