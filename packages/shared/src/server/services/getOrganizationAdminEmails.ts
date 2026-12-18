import { Role } from "@prisma/client";
import { prisma } from "../../db";

/** The emails of an organization's owners and admins. */
export async function getOrganizationAdminEmails(
  orgId: string,
): Promise<string[]> {
  const orgAdmins = await prisma.organizationMembership.findMany({
    where: {
      orgId,
      role: {
        in: [Role.OWNER, Role.ADMIN],
      },
    },
    include: {
      user: {
        select: {
          email: true,
        },
      },
    },
  });

  return Array.from(
    new Set(
      orgAdmins
        .map((membership) => membership.user.email)
        .filter((email): email is string => Boolean(email)),
    ),
  );
}
