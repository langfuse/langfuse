import { type NextApiRequest, type NextApiResponse } from "next";

import { toGroupRoles } from "@/src/ee/features/groups/server/groupService";
import { prisma } from "@langfuse/shared/src/db";

/** handleGetGroups lists the org's groups with the org and project roles each one grants. */
export async function handleGetGroups(
  req: NextApiRequest,
  res: NextApiResponse,
  orgId: string,
) {
  const groups = await prisma.group.findMany({
    where: { orgId },
    orderBy: [{ displayName: "asc" }, { id: "asc" }],
    select: {
      id: true,
      displayName: true,
      externalId: true,
      source: true,
      createdAt: true,
      updatedAt: true,
      roleAssignments: {
        where: { OR: [{ projectId: null }, { project: { deletedAt: null } }] },
        orderBy: [{ projectId: "asc" }],
        select: { projectId: true, systemRole: true },
      },
    },
  });

  return res.status(200).json({
    groups: groups.map(({ roleAssignments, ...group }) => ({
      ...group,
      ...toGroupRoles(roleAssignments),
    })),
  });
}
