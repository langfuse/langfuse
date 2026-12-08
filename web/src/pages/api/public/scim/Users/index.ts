import { type NextApiRequest, type NextApiResponse } from "next";
import { handleScimUsersCollection } from "@/src/ee/features/scim/server/scimUsersCollection";
import { authorizeScimUsersRequest } from "@/src/features/scim/server/scimUsers";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  // Auth and entitlement check; the implementation lives in ee.
  const actor = await authorizeScimUsersRequest(req, res, {
    route: "/api/public/scim/Users",
    methods: ["GET", "POST"],
  });
  if (!actor) return;

  return handleScimUsersCollection(req, res, actor);
}
