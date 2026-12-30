import {
  type IngestionLimit,
  type Organization,
  type PrismaClient,
  prisma as defaultPrisma,
} from "@langfuse/shared/src/db";
import {
  type InternalServerError,
  type ServiceUnavailableError,
} from "@langfuse/shared";

import { infrastructureError } from "./infrastructureError";
import { type ErrorResult, type Success } from "./types";

/** OrganizationRepository reads an org with its live projects, returning a null miss or an infra failure as a value. */
export class OrganizationRepository {
  constructor(private readonly prisma: PrismaClient = defaultPrisma) {}

  /** getOrganizationByOrgId loads an org and all its live project ids by org id, carrying a null miss on success. */
  async getOrganizationByOrgId(orgId: string): Promise<GetOrganizationResult> {
    try {
      const organization = await this.prisma.organization.findUnique({
        where: { id: orgId },
        include: {
          projects: { where: { deletedAt: null }, select: { id: true } },
          ingestionLimits: true,
        },
      });
      return { success: true, organization };
    } catch (error) {
      return infrastructureError(`failed to load org ${orgId}`, error);
    }
  }

  /** getOrganizationByProjectId loads the org owning a live project, carrying only that project id, or a null miss on success for a soft-deleted or unknown project. */
  async getOrganizationByProjectId(
    projectId: string,
  ): Promise<GetOrganizationResult> {
    try {
      const organization = await this.prisma.organization.findFirst({
        where: { projects: { some: { id: projectId, deletedAt: null } } },
        include: {
          ingestionLimits: {
            where: { OR: [{ projectId: null }, { projectId }] },
          },
        },
      });
      return {
        success: true,
        organization: organization
          ? { ...organization, projects: [{ id: projectId }] }
          : null,
      };
    } catch (error) {
      return infrastructureError(
        `failed to load org for project ${projectId}`,
        error,
      );
    }
  }

  /** getOrganizationsByUserId loads every org the user is a member of, each with all its live project ids. */
  async getOrganizationsByUserId(
    userId: string,
  ): Promise<GetOrganizationsResult> {
    try {
      const organizations = await this.prisma.organization.findMany({
        where: { organizationMemberships: { some: { userId } } },
        include: {
          projects: { where: { deletedAt: null }, select: { id: true } },
        },
      });
      return { success: true, organizations };
    } catch (error) {
      return infrastructureError(
        `failed to load orgs of user ${userId}`,
        error,
      );
    }
  }
}

/** OrganizationWithProjects is the raw org row plus its live project ids. */
export type OrganizationWithProjects = Organization & {
  projects: { id: string }[];
  ingestionLimits?: IngestionLimit[];
};

/** GetOrganizationResult is the loaded org or a null miss, or an infra failure. */
export type GetOrganizationResult =
  | (Success & { organization: OrganizationWithProjects | null })
  | ErrorResult<InternalServerError | ServiceUnavailableError>;

/** GetOrganizationsResult is the loaded orgs, or an infra failure. */
export type GetOrganizationsResult =
  | (Success & { organizations: OrganizationWithProjects[] })
  | ErrorResult<InternalServerError | ServiceUnavailableError>;
