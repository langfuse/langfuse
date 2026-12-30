import { prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import { OrganizationId, ProjectId } from "@langfuse/shared/rbac";
import { organizationNameSchema } from "@/src/features/organizations/utils/organizationNameSchema";
import { auditLog } from "@/src/features/audit-logs/auditLog";
import { getPoliciesForUser } from "@/src/features/auth/policy/contextResolver";
import { authorize } from "@/src/features/rbac/authorize";
import { userEmailQuerySchema } from "@/src/ee/features/admin-api/server/userEmailQuery";
import { type NextApiRequest, type NextApiResponse } from "next";
import { z } from "zod";

const organizationProjectSelect = {
  id: true,
  name: true,
  metadata: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * findUserOrganizations returns the organizations a user belongs to, with the
 * user's organization role and the projects they can read in each, as the
 * session resolves them (own and group roles).
 */
async function findUserOrganizations(email: string) {
  const user = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });
  if (!user) return [];

  const [memberships, policies] = await Promise.all([
    prisma.organizationMembership.findMany({
      where: { userId: user.id },
      select: {
        role: true,
        organization: {
          select: {
            id: true,
            name: true,
            createdAt: true,
            metadata: true,
            projects: {
              select: organizationProjectSelect,
              where: { deletedAt: null },
              orderBy: { name: "asc" },
            },
          },
        },
      },
      orderBy: { organization: { name: "asc" } },
    }),
    getPoliciesForUser(prisma, user.id),
  ]);

  const context = { policies: [policies] };
  return memberships.map(({ role, organization }) => ({
    ...organization,
    metadata: organization.metadata ?? {},
    role,
    projects: organization.projects.filter(
      (project) =>
        authorize(
          context,
          OrganizationId(organization.id),
          "project:read",
          ProjectId(project.id),
        ).success,
    ),
  }));
}

/**
 * handleGetOrganizations lists all organizations of the instance. With an
 * `email` query param, it lists only the organizations that user belongs to.
 */
export async function handleGetOrganizations(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const query = userEmailQuerySchema.safeParse(req.query);
  if (!query.success) {
    return res.status(400).json({ error: "Invalid email" });
  }
  const { email } = query.data;
  if (email) {
    return res.status(200).json({
      organizations: await findUserOrganizations(email),
    });
  }

  const organizations = await prisma.organization.findMany({
    select: {
      id: true,
      name: true,
      createdAt: true,
      metadata: true,
      projects: {
        select: organizationProjectSelect,
        where: {
          deletedAt: null,
        },
      },
    },
  });
  return res.status(200).json({
    organizations: organizations.map((org) => ({
      ...org,
      metadata: org.metadata ?? {},
      projects: org.projects,
    })),
  });
}

export async function handleCreateOrganization(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const validationResult = z
    .object({ name: organizationNameSchema })
    .safeParse(req.body);

  if (!validationResult.success) {
    res.status(400).json({
      error: "Invalid request body",
      details: z.formatError(validationResult.error),
    });
    return;
  }

  const { name } = validationResult.data;

  const { metadata } = req.body;
  if (metadata !== undefined && typeof metadata !== "object") {
    try {
      JSON.parse(metadata);
    } catch (error) {
      return res.status(400).json({
        message: `Invalid metadata. Should be a valid JSON object: ${error}`,
      });
    }
  }

  // Create the organization in the database
  const organization = await prisma.organization.create({
    data: {
      name,
      metadata,
    },
    select: {
      id: true,
      name: true,
      createdAt: true,
      metadata: true,
      projects: {
        select: {
          id: true,
          name: true,
          metadata: true,
          createdAt: true,
          updatedAt: true,
        },
        where: {
          deletedAt: null,
        },
      },
    },
  });

  // Log the organization creation
  await auditLog({
    resourceType: "organization",
    resourceId: organization.id,
    action: "create",
    orgId: organization.id,
    orgRole: "ADMIN",
    after: organization,
    apiKeyId: "ADMIN_KEY",
  });

  logger.info(`Created organization ${organization.id} via admin API`);

  return res.status(201).json({
    id: organization.id,
    name: organization.name,
    createdAt: organization.createdAt,
    metadata: organization.metadata ?? {},
    projects: organization.projects,
  });
}
