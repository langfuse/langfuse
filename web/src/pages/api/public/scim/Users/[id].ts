import { type NextApiRequest, type NextApiResponse } from "next";
import { handleScimUserResource } from "@/src/ee/features/scim/server/scimUserResource";
import { authorizeScimUsersRequest } from "@/src/features/scim/server/scimUsers";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  // Auth and entitlement check; the implementation lives in ee.
  const actor = await authorizeScimUsersRequest(req, res, {
    route: "/api/public/scim/Users/[id]",
    methods: ["GET", "DELETE", "PATCH", "PUT"],
  });
  if (!actor) return;

  return handleScimUserResource(req, res, actor);
}
