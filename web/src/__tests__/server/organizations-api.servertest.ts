import {
  makeZodVerifiedAPICall,
  makeAPICall,
} from "@/src/__tests__/test-utils";
import { prisma, type Prisma } from "@langfuse/shared/src/db";
import {
  createOrgMembership,
  createProjectMembership,
} from "@langfuse/shared/memberships";
import { z } from "zod";
import { randomUUID } from "crypto";
import {
  createApiKey,
  createBasicAuthHeader,
  invalidateCachedOrgApiKeys,
} from "@langfuse/shared/src/server";
import { assignRole } from "@langfuse/shared/rbac/server";
import { Role } from "@langfuse/shared";
import {
  ApiKeyId,
  GroupId,
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";

// Schema for organization project response
const OrganizationProjectSchema = z.object({
  id: z.string(),
  name: z.string(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});

// Schema for organization response
const OrganizationResponseSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  metadata: z.object({}),
  projects: z.array(OrganizationProjectSchema),
});

// Schema for multiple organizations response
const OrganizationsListSchema = z.object({
  organizations: z.array(OrganizationResponseSchema),
});

// Schema for the organizations of a user, filtered by email
const UserOrganizationsListSchema = z.object({
  organizations: z.array(
    OrganizationResponseSchema.extend({
      metadata: z.record(z.string(), z.unknown()),
      role: z.enum(Role),
    }),
  ),
});

// Schema for delete response
const DeleteResponseSchema = z.object({
  success: z.boolean(),
});

// Schema for API key response
const ApiKeyResponseSchema = z.object({
  id: z.string(),
  createdAt: z.iso.datetime(),
  publicKey: z.string(),
  secretKey: z.string(),
  displaySecretKey: z.string(),
  name: z.string().nullable(),
  note: z.string().nullable(),
  expiresAt: z.iso.datetime().nullable(),
  role: z.string(),
});

// Schema for API key list response
const ApiKeyListSchema = z.object({
  apiKeys: z.array(
    z.object({
      id: z.string(),
      createdAt: z.iso.datetime(),
      expiresAt: z.iso.datetime().nullable(),
      lastUsedAt: z.iso.datetime().nullable(),
      name: z.string().nullable(),
      note: z.string().nullable(),
      role: z.string().nullable(),
      publicKey: z.string(),
      displaySecretKey: z.string(),
    }),
  ),
});

describe("Admin Organizations API", () => {
  const ADMIN_API_KEY = process.env.ADMIN_API_KEY;

  describe("POST /api/admin/organizations", () => {
    it("should create a new organization with valid admin authentication", async () => {
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const metadata = { tier: "testing", users: 5 };

      const response = await makeZodVerifiedAPICall(
        OrganizationResponseSchema,
        "POST",
        "/api/admin/organizations",
        {
          name: uniqueOrgName,
          metadata: metadata,
        },
        `Bearer ${ADMIN_API_KEY}`,
        201, // Expected status code is 201 Created
      );

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        name: uniqueOrgName,
        metadata: metadata,
      });
      expect(response.body.id).toBeDefined();
      expect(response.body.createdAt).toBeDefined();
      expect(response.body.projects).toBeDefined();
      expect(Array.isArray(response.body.projects)).toBe(true);
      expect(response.body.projects).toHaveLength(0);

      // Verify the organization was actually created in the database
      const org = await prisma.organization.findUnique({
        where: { id: response.body.id },
      });
      expect(org).not.toBeNull();
      expect(org?.name).toBe(uniqueOrgName);
      expect(org?.metadata).toEqual(metadata);
    });

    it("should create a new organization without metadata", async () => {
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;

      const response = await makeZodVerifiedAPICall(
        OrganizationResponseSchema,
        "POST",
        "/api/admin/organizations",
        {
          name: uniqueOrgName,
        },
        `Bearer ${ADMIN_API_KEY}`,
        201, // Expected status code is 201 Created
      );

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        name: uniqueOrgName,
        metadata: {},
      });
      expect(response.body.id).toBeDefined();
      expect(response.body.createdAt).toBeDefined();

      // Verify the organization was actually created in the database
      const org = await prisma.organization.findUnique({
        where: { id: response.body.id },
      });
      expect(org).not.toBeNull();
      expect(org?.name).toBe(uniqueOrgName);
      expect(org?.metadata).toBeNull();
    });

    it("should return 401 when no authorization header is provided", async () => {
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;

      const result = await makeAPICall<{ error: string }>(
        "POST",
        "/api/admin/organizations",
        {
          name: uniqueOrgName,
        },
      );
      expect(result.status).toBe(401);
      expect(result.body.error).toContain("Unauthorized");
    });

    it("should return 401 when invalid admin API key is provided", async () => {
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;

      const result = await makeAPICall<{ error: string }>(
        "POST",
        "/api/admin/organizations",
        {
          name: uniqueOrgName,
        },
        "Bearer invalid-admin-key",
      );
      expect(result.status).toBe(401);
      expect(result.body.error).toContain("Unauthorized");
    });

    it("should return 400 when organization name is too short", async () => {
      const result = await makeAPICall<{ error: string }>(
        "POST",
        "/api/admin/organizations",
        {
          name: "A", // Short name
        },
        `Bearer ${ADMIN_API_KEY}`,
      );
      expect(result.status).toBe(400);
      expect(result.body.error).toContain("Invalid request body");
    });

    it("should return 400 when organization name is too long", async () => {
      const result = await makeAPICall<{ error: string }>(
        "POST",
        "/api/admin/organizations",
        {
          name: "A".repeat(61), // More than 60 characters
        },
        `Bearer ${ADMIN_API_KEY}`,
      );
      expect(result.status).toBe(400);
      expect(result.body.error).toContain("Invalid request body");
    });
  });

  describe("GET /api/admin/organizations", () => {
    let testOrgId: string;

    beforeAll(async () => {
      // Create a test organization to retrieve
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const org = await prisma.organization.create({
        data: { name: uniqueOrgName, metadata: { tier: "testing", users: 5 } },
      });
      testOrgId = org.id;
    });

    afterAll(async () => {
      // Clean up test organization
      await prisma.organization
        .delete({
          where: { id: testOrgId },
        })
        .catch(() => {
          /* ignore if already deleted */
        });
    });

    it("should get all organizations with valid admin authentication", async () => {
      const response = await makeZodVerifiedAPICall(
        OrganizationsListSchema,
        "GET",
        "/api/admin/organizations",
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.organizations)).toBe(true);
      expect(response.body.organizations.length).toBeGreaterThan(0);
      // Verify the test organization is in the list
      expect(
        response.body.organizations.some((org) => org.id === testOrgId),
      ).toBe(true);
      expect(
        response.body.organizations.find((org) => org.id === testOrgId)
          ?.metadata,
      ).toEqual({ tier: "testing", users: 5 });
      // Verify projects field is present for all organizations
      response.body.organizations.forEach((org) => {
        expect(org.projects).toBeDefined();
        expect(Array.isArray(org.projects)).toBe(true);
      });
    });

    it("should return 401 when no authorization header is provided", async () => {
      const result = await makeAPICall<{ error: string }>(
        "GET",
        "/api/admin/organizations",
      );
      expect(result.status).toBe(401);
      expect(result.body.error).toContain("Unauthorized");
    });
  });

  describe("GET /api/admin/organizations?email=", () => {
    let ownerOrgId: string;
    let viewerOrgId: string;
    let noneOrgId: string;
    let gatewayOrgId: string;
    let otherOrgId: string;
    let ownerProjectId: string;
    let viewerProjectId: string;
    let noneScopedProjectId: string;
    let userId: string;
    let userEmail: string;
    let userWithoutOrgsId: string;
    let userWithoutOrgsEmail: string;

    const organizationsByEmailUrl = (email: string) =>
      `/api/admin/organizations?email=${encodeURIComponent(email)}`;

    beforeAll(async () => {
      const suffix = randomUUID().substring(0, 8);
      const createOrg = async (name: string, metadata?: { tier: string }) =>
        (
          await prisma.organization.create({
            data: { name: `${name} ${suffix}`, metadata },
          })
        ).id;
      ownerOrgId = await createOrg("A Owner Org", { tier: "testing" });
      viewerOrgId = await createOrg("B Viewer Org");
      noneOrgId = await createOrg("C None Org");
      gatewayOrgId = await createOrg("D Gateway Org");
      otherOrgId = await createOrg("E Other Org");

      const createProject = async (
        name: string,
        orgId: string,
        deletedAt?: Date,
      ) =>
        (
          await prisma.project.create({
            data: { name: `${name} ${suffix}`, orgId, deletedAt },
          })
        ).id;
      ownerProjectId = await createProject("Owner Project", ownerOrgId);
      await createProject("Deleted Project", ownerOrgId, new Date());
      viewerProjectId = await createProject("Viewer Project", viewerOrgId);
      noneScopedProjectId = await createProject("A Scoped Project", noneOrgId);
      await createProject("B Hidden Project", noneOrgId);
      await createProject("Gateway Project", gatewayOrgId);
      await createProject("Other Project", otherOrgId);

      userEmail = `org-filter-user-${suffix}@example.com`;
      userId = (
        await prisma.user.create({
          data: { email: userEmail, name: "Org Filter User" },
        })
      ).id;
      const addMember = (orgId: string, role: Role) =>
        createOrgMembership(prisma, { orgId, userId, role });
      await addMember(ownerOrgId, Role.OWNER);
      const viewerMembership = await addMember(viewerOrgId, Role.VIEWER);
      await createProjectMembership(prisma, {
        orgId: viewerOrgId,
        orgMembershipId: viewerMembership.id,
        projectId: viewerProjectId,
        userId,
        role: Role.ADMIN,
      });
      const noneMembership = await addMember(noneOrgId, Role.NONE);
      await createProjectMembership(prisma, {
        orgId: noneOrgId,
        orgMembershipId: noneMembership.id,
        projectId: noneScopedProjectId,
        userId,
        role: Role.MEMBER,
      });
      await addMember(gatewayOrgId, Role.AI_GATEWAY);

      // Stored emails can be non-email userNames (SCIM)
      userWithoutOrgsEmail = `no-orgs-user-${suffix}`;
      userWithoutOrgsId = (
        await prisma.user.create({
          data: { email: userWithoutOrgsEmail, name: "No Orgs User" },
        })
      ).id;
    });

    afterAll(async () => {
      await prisma.user.deleteMany({
        where: { id: { in: [userId, userWithoutOrgsId] } },
      });
      const orgIds = [
        ownerOrgId,
        viewerOrgId,
        noneOrgId,
        gatewayOrgId,
        otherOrgId,
      ];
      await prisma.project.deleteMany({ where: { orgId: { in: orgIds } } });
      await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    });

    it("should return only the user's organizations with roles and accessible projects", async () => {
      const response = await makeZodVerifiedAPICall(
        UserOrganizationsListSchema,
        "GET",
        organizationsByEmailUrl(userEmail),
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(
        response.body.organizations.map((org) => ({
          id: org.id,
          role: org.role,
          metadata: org.metadata,
          projectIds: org.projects.map((project) => project.id),
        })),
      ).toEqual([
        // Deleted projects are omitted
        {
          id: ownerOrgId,
          role: Role.OWNER,
          metadata: { tier: "testing" },
          projectIds: [ownerProjectId],
        },
        {
          id: viewerOrgId,
          role: Role.VIEWER,
          metadata: {},
          projectIds: [viewerProjectId],
        },
        // With org role NONE, only projects with a project role are listed
        {
          id: noneOrgId,
          role: Role.NONE,
          metadata: {},
          projectIds: [noneScopedProjectId],
        },
        // AI_GATEWAY grants no project access
        {
          id: gatewayOrgId,
          role: Role.AI_GATEWAY,
          metadata: {},
          projectIds: [],
        },
      ]);
    });

    it("should match the email case-insensitively", async () => {
      const response = await makeZodVerifiedAPICall(
        UserOrganizationsListSchema,
        "GET",
        organizationsByEmailUrl(userEmail.toUpperCase()),
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(response.body.organizations.map((org) => org.id)).toEqual([
        ownerOrgId,
        viewerOrgId,
        noneOrgId,
        gatewayOrgId,
      ]);
    });

    describe("project access beyond the organization role", () => {
      let orgId: string;
      let memberId: string;
      let memberEmail: string;
      let orgMembershipId: string;
      let grantedProjectId: string;
      let otherProjectId: string;

      const setUp = async (orgRole: Role) => {
        const suffix = randomUUID().substring(0, 8);
        orgId = (
          await prisma.organization.create({
            data: { name: `Access Org ${suffix}` },
          })
        ).id;
        grantedProjectId = (
          await prisma.project.create({
            data: { name: `A Project ${suffix}`, orgId },
          })
        ).id;
        otherProjectId = (
          await prisma.project.create({
            data: { name: `B Project ${suffix}`, orgId },
          })
        ).id;
        memberEmail = `access-user-${suffix}@example.com`;
        memberId = (await prisma.user.create({ data: { email: memberEmail } }))
          .id;
        orgMembershipId = (
          await createOrgMembership(prisma, {
            orgId,
            userId: memberId,
            role: orgRole,
          })
        ).id;
      };

      const projectIdsOf = async () => {
        const response = await makeZodVerifiedAPICall(
          UserOrganizationsListSchema,
          "GET",
          organizationsByEmailUrl(memberEmail),
          undefined,
          `Bearer ${ADMIN_API_KEY}`,
          200,
        );
        return response.body.organizations.map((org) =>
          org.projects.map((project) => project.id),
        );
      };

      afterEach(async () => {
        await prisma.user.deleteMany({ where: { id: memberId } });
        await prisma.project.deleteMany({ where: { orgId } });
        await prisma.organization.deleteMany({ where: { id: orgId } });
      });

      it("should omit a project whose project role NONE overrides the organization role", async () => {
        await setUp(Role.MEMBER);
        await createProjectMembership(prisma, {
          orgId,
          orgMembershipId,
          projectId: grantedProjectId,
          userId: memberId,
          role: Role.NONE,
        });

        expect(await projectIdsOf()).toEqual([[otherProjectId]]);
      });

      it("should list a project readable only through a group role", async () => {
        await setUp(Role.NONE);
        const group = await prisma.group.create({
          data: { orgId, displayName: "Readers", source: "SCIM" },
        });
        await prisma.groupMembership.create({
          data: { groupId: group.id, orgMembershipId },
        });
        await assignRole(prisma, {
          tenantId: OrganizationId(orgId),
          ownerId: ProjectId(grantedProjectId),
          principalId: GroupId(group.id),
          roleId: SystemRoleId(Role.VIEWER),
          tags: [],
        });

        expect(await projectIdsOf()).toEqual([[grantedProjectId]]);
      });
    });

    it.each([
      ["a user without memberships", () => userWithoutOrgsEmail],
      ["an unknown email", () => `nonexistent-${randomUUID()}@example.com`],
    ])("should return an empty list for %s", async (_, email) => {
      const response = await makeZodVerifiedAPICall(
        UserOrganizationsListSchema,
        "GET",
        organizationsByEmailUrl(email()),
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(response.body.organizations).toEqual([]);
    });

    it.each([
      ["empty", "/api/admin/organizations?email="],
      [
        "longer than 320 characters",
        `/api/admin/organizations?email=${"a".repeat(321)}`,
      ],
      ["repeated", "/api/admin/organizations?email=a@b.com&email=c@d.com"],
    ])("should return 400 for an email that is %s", async (_, url) => {
      const result = await makeAPICall<{ error: string }>(
        "GET",
        url,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(400);
      expect(result.body.error).toContain("Invalid email");
    });
  });

  describe("GET /api/admin/organizations/[organizationId]", () => {
    let testOrgId: string;

    beforeAll(async () => {
      // Create a test organization to retrieve
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const org = await prisma.organization.create({
        data: { name: uniqueOrgName, metadata: { tier: "testing", users: 5 } },
      });
      testOrgId = org.id;
    });

    afterAll(async () => {
      // Clean up test organization
      await prisma.organization
        .delete({
          where: { id: testOrgId },
        })
        .catch(() => {
          /* ignore if already deleted */
        });
    });

    it("should get a specific organization by ID", async () => {
      const response = await makeZodVerifiedAPICall(
        OrganizationResponseSchema,
        "GET",
        `/api/admin/organizations/${testOrgId}`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(testOrgId);
      expect(response.body.metadata).toEqual({ tier: "testing", users: 5 });
      expect(response.body.projects).toBeDefined();
      expect(Array.isArray(response.body.projects)).toBe(true);
    });

    it("should return projects when organization has projects", async () => {
      // Create a test organization with a project
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const org = await prisma.organization.create({
        data: { name: uniqueOrgName, metadata: { tier: "testing" } },
      });

      // Create a project for this organization
      const projectName = `Test Project ${randomUUID().substring(0, 8)}`;
      const project = await prisma.project.create({
        data: {
          name: projectName,
          orgId: org.id,
          metadata: { environment: "test" },
        },
      });

      // Get the organization via API
      const response = await makeZodVerifiedAPICall(
        OrganizationResponseSchema,
        "GET",
        `/api/admin/organizations/${org.id}`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(org.id);
      expect(response.body.projects).toBeDefined();
      expect(Array.isArray(response.body.projects)).toBe(true);
      expect(response.body.projects.length).toBe(1);
      expect(response.body.projects[0].id).toBe(project.id);
      expect(response.body.projects[0].name).toBe(projectName);
      expect(response.body.projects[0].metadata).toEqual({
        environment: "test",
      });
      expect(response.body.projects[0].createdAt).toBeDefined();
      expect(response.body.projects[0].updatedAt).toBeDefined();

      // Clean up
      await prisma.organization.delete({
        where: { id: org.id },
      });
    });

    it("should return 404 when getting a non-existent organization", async () => {
      const nonExistentId = randomUUID();
      const result = await makeAPICall<{ error: string }>(
        "GET",
        `/api/admin/organizations/${nonExistentId}`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(404);
      expect(result.body.error).toContain("Organization not found");
    });
  });

  describe("PUT /api/admin/organizations/[organizationId]", () => {
    let testOrgId: string;

    beforeEach(async () => {
      // Create a test organization to update
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const org = await prisma.organization.create({
        data: { name: uniqueOrgName, metadata: { tier: "testing", users: 5 } },
      });
      testOrgId = org.id;
    });

    afterEach(async () => {
      // Clean up test organization
      await prisma.organization
        .delete({
          where: { id: testOrgId },
        })
        .catch(() => {
          /* ignore if already deleted */
        });
    });

    it("should update an organization with valid admin authentication", async () => {
      const newName = `Updated Org ${randomUUID().substring(0, 8)}`;
      const newMetadata = { tier: "updated", users: 10, featureX: true };

      const response = await makeZodVerifiedAPICall(
        OrganizationResponseSchema,
        "PUT",
        `/api/admin/organizations/${testOrgId}`,
        {
          name: newName,
          metadata: newMetadata,
        },
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        id: testOrgId,
        name: newName,
        metadata: newMetadata,
      });

      // Verify the organization was actually updated in the database
      const org = await prisma.organization.findUnique({
        where: { id: testOrgId },
      });
      expect(org).not.toBeNull();
      expect(org?.name).toBe(newName);
      expect(org?.metadata).toEqual(newMetadata);
    });

    it("should return 404 when updating a non-existent organization", async () => {
      const nonExistentId = randomUUID();
      const result = await makeAPICall<{ error: string }>(
        "PUT",
        `/api/admin/organizations/${nonExistentId}`,
        {
          name: "New Name",
        },
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(404);
      expect(result.body.error).toContain("Organization not found");
    });

    it("should return 400 when updating with invalid name", async () => {
      const result = await makeAPICall<{ error: string }>(
        "PUT",
        `/api/admin/organizations/${testOrgId}`,
        {
          name: "A", // Short name
        },
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(400);
      expect(result.body.error).toContain("Invalid request body");
    });

    it("should return 401 when no authorization header is provided", async () => {
      const result = await makeAPICall<{ error: string }>(
        "PUT",
        `/api/admin/organizations/${testOrgId}`,
        {
          name: "New Name",
        },
      );

      expect(result.status).toBe(401);
      expect(result.body.error).toContain("Unauthorized");
    });
  });

  describe("DELETE /api/admin/organizations/[organizationId]", () => {
    let testOrgId: string;

    beforeEach(async () => {
      // Create a test organization to delete
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const org = await prisma.organization.create({
        data: { name: uniqueOrgName, metadata: { tier: "testing", users: 5 } },
      });
      testOrgId = org.id;
    });

    afterEach(async () => {
      // Clean up test organization if not deleted by test
      await prisma.organization
        .delete({
          where: { id: testOrgId },
        })
        .catch(() => {
          /* ignore if already deleted */
        });
    });

    it("should delete an organization with valid admin authentication", async () => {
      // Create a test organization to delete
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const orgId = (
        await prisma.organization.create({
          data: {
            name: uniqueOrgName,
            metadata: { tier: "testing", users: 5 },
          },
        })
      ).id;

      const response = await makeZodVerifiedAPICall(
        DeleteResponseSchema,
        "DELETE",
        `/api/admin/organizations/${orgId}`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
      });

      // Verify the organization was actually deleted from the database
      const org = await prisma.organization.findUnique({
        where: { id: orgId },
      });
      expect(org).toBeNull();
    });

    it("should return 404 when deleting a non-existent organization", async () => {
      const nonExistentId = randomUUID();
      const result = await makeAPICall<{ error: string }>(
        "DELETE",
        `/api/admin/organizations/${nonExistentId}`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(404);
      expect(result.body.error).toContain("Organization not found");
    });

    it("should return 400 when organization has projects", async () => {
      // Create a project for the test organization
      await prisma.project.create({
        data: {
          name: "Test Project",
          orgId: testOrgId,
        },
      });

      const result = await makeAPICall<{ error: string }>(
        "DELETE",
        `/api/admin/organizations/${testOrgId}`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(400);
      expect(result.body.error).toContain(
        "Cannot delete organization with existing projects",
      );

      // Clean up the project
      await prisma.project.deleteMany({
        where: { orgId: testOrgId },
      });
    });

    it("should return 401 when no authorization header is provided", async () => {
      const result = await makeAPICall<{ error: string }>(
        "DELETE",
        `/api/admin/organizations/${testOrgId}`,
      );

      expect(result.status).toBe(401);
      expect(result.body.error).toContain("Unauthorized");
    });
  });

  describe("GET /api/admin/organizations/[organizationId]/apiKeys", () => {
    let testOrgId: string;

    beforeAll(async () => {
      // Create a test organization
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const org = await prisma.organization.create({
        data: { name: uniqueOrgName, metadata: { tier: "testing", users: 5 } },
      });
      testOrgId = org.id;

      // Create a test API key for the organization
      await createApiKey(prisma, {
        tenant: OrganizationId(testOrgId),
        scope: OrganizationId(testOrgId),
        role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
        createdBy: "system",
        name: "Test API Key",
      });
    });

    afterAll(async () => {
      // Clean up test organization and its API keys
      await prisma.apiKey.deleteMany({
        where: { orgId: testOrgId },
      });
      await prisma.organization
        .delete({
          where: { id: testOrgId },
        })
        .catch(() => {
          /* ignore if already deleted */
        });
    });

    it("should get all API keys for an organization with valid admin authentication", async () => {
      const response = await makeZodVerifiedAPICall(
        ApiKeyListSchema,
        "GET",
        `/api/admin/organizations/${testOrgId}/apiKeys`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(response.status).toBe(200);
      expect(Array.isArray(response.body.apiKeys)).toBe(true);
      expect(response.body.apiKeys.length).toBeGreaterThan(0);
      expect(response.body.apiKeys[0]).toMatchObject({
        name: "Test API Key",
        note: "Test API Key",
        role: "LEGACY_ORGANIZATION_API_KEY",
      });
    });

    it("should return 404 when getting API keys for a non-existent organization", async () => {
      const nonExistentId = randomUUID();
      const result = await makeAPICall<{ error: string }>(
        "GET",
        `/api/admin/organizations/${nonExistentId}/apiKeys`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(404);
      expect(result.body.error).toContain("Organization not found");
    });
  });

  describe("POST /api/admin/organizations/[organizationId]/apiKeys", () => {
    let testOrgId: string;

    beforeEach(async () => {
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const org = await prisma.organization.create({
        data: { name: uniqueOrgName, metadata: { tier: "testing", users: 5 } },
      });
      testOrgId = org.id;
    });

    afterEach(async () => {
      // Clean up test API keys and organization
      await prisma.apiKey.deleteMany({
        where: { orgId: testOrgId },
      });
      await prisma.organization
        .delete({
          where: { id: testOrgId },
        })
        .catch(() => {
          /* ignore if already deleted */
        });
    });

    it.each([
      {
        label: "omitted",
        role: undefined,
        expiresAt: undefined,
        name: "Named key",
      },
      { label: "null", role: null, expiresAt: null, name: "Named key" },
      {
        label: "omitted with empty name",
        role: undefined,
        expiresAt: undefined,
        name: "",
      },
      {
        label: "null with expiration",
        name: undefined,
        role: null,
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      },
    ])(
      "provisions a key with $label role and lists its expiration",
      async ({ role, expiresAt, name }) => {
        const response = await makeAPICall<
          z.infer<typeof ApiKeyResponseSchema>
        >(
          "POST",
          `/api/admin/organizations/${testOrgId}/apiKeys`,
          { name, role, expiresAt },
          `Bearer ${ADMIN_API_KEY}`,
        );
        expect(response.status).toBe(201);
        expect(response.body).toMatchObject({
          name: name ?? null,
          note: name ?? null,
          expiresAt: expiresAt ?? null,
          role: "LEGACY_ORGANIZATION_API_KEY",
        });

        const stored = await prisma.apiKey.findUniqueOrThrow({
          where: { id: response.body.id },
          include: { roleAssignments: true },
        });
        expect(stored.note).toBe(name ?? null);
        expect(stored.expiresAt?.toISOString() ?? null).toBe(expiresAt ?? null);
        expect(stored.roleAssignments).toMatchObject([
          { systemRole: "LEGACY_ORGANIZATION_API_KEY" },
        ]);

        const listed = await makeAPICall<z.infer<typeof ApiKeyListSchema>>(
          "GET",
          `/api/admin/organizations/${testOrgId}/apiKeys`,
          undefined,
          `Bearer ${ADMIN_API_KEY}`,
        );
        expect(listed.status).toBe(200);
        ApiKeyListSchema.parse(listed.body);
        const listedKey = listed.body.apiKeys.find(
          (key) => key.id === stored.id,
        );
        expect(listedKey).toMatchObject({
          name: name ?? null,
          note: name ?? null,
          expiresAt: expiresAt ?? null,
          role: "LEGACY_ORGANIZATION_API_KEY",
        });
        for (const field of [
          "secretKey",
          "hashedSecretKey",
          "fastHashedSecretKey",
          "roleAssignments",
        ]) {
          expect(listedKey).not.toHaveProperty(field);
        }
      },
    );

    it.each([
      { label: "both name and note", body: { name: "same", note: "same" } },
      { label: "empty name and note", body: { name: "", note: "" } },
      { label: "empty name with note", body: { name: "", note: "alias" } },
      { label: "name with empty note", body: { name: "name", note: "" } },
      { label: "null name", body: { name: null } },
      { label: "past expiration", body: { expiresAt: "2000-01-01T00:00:00Z" } },
      { label: "invalid expiration", body: { expiresAt: "not-a-date" } },
      { label: "numeric expiration", body: { expiresAt: 4_102_444_800_000 } },
      { label: "empty role", body: { role: "" } },
      {
        label: "explicit legacy role",
        body: { role: "LEGACY_ORGANIZATION_API_KEY" },
      },
      {
        label: "wrong-scope legacy role",
        body: { role: "LEGACY_PROJECT_API_KEY" },
      },
      { label: "ingest role", body: { role: "INGEST" } },
      { label: "gateway role", body: { role: "AI_GATEWAY" } },
      { label: "role array", body: { role: [] } },
    ])("rejects $label without creating a key", async ({ body }) => {
      const before = await prisma.apiKey.count({ where: { orgId: testOrgId } });
      const result = await makeAPICall<{ error: string }>(
        "POST",
        `/api/admin/organizations/${testOrgId}/apiKeys`,
        body,
        `Bearer ${ADMIN_API_KEY}`,
      );
      expect(result.status).toBe(400);
      expect(result.body.error).toEqual(expect.any(String));
      expect(await prisma.apiKey.count({ where: { orgId: testOrgId } })).toBe(
        before,
      );
    });

    it.each(["ADMIN", "VIEWER", "SCORES_INGEST"] as const)(
      "provisions a key with the %s role under the default env",
      async (role) => {
        const response = await makeAPICall<
          z.infer<typeof ApiKeyResponseSchema>
        >(
          "POST",
          `/api/admin/organizations/${testOrgId}/apiKeys`,
          { role },
          `Bearer ${ADMIN_API_KEY}`,
        );
        expect(response.status).toBe(201);
        expect(response.body.role).toBe(role);

        const stored = await prisma.apiKey.findUniqueOrThrow({
          where: { id: response.body.id },
          include: { roleAssignments: true },
        });
        expect(stored.roleAssignments).toMatchObject([{ systemRole: role }]);
      },
    );

    it("should create a new API key for an organization with valid admin authentication", async () => {
      const response = await makeZodVerifiedAPICall(
        ApiKeyResponseSchema,
        "POST",
        `/api/admin/organizations/${testOrgId}/apiKeys`,
        {
          note: "Test API Key",
        },
        `Bearer ${ADMIN_API_KEY}`,
        201,
      );

      expect(response.status).toBe(201);
      expect(response.body.publicKey).toMatch(/^pk-lf-/);
      expect(response.body.secretKey).toMatch(/^sk-lf-/);
      expect(response.body.note).toBe("Test API Key");
      expect(response.body.name).toBe("Test API Key");
      expect(response.body.expiresAt).toBeNull();
      expect(response.body.role).toBe("LEGACY_ORGANIZATION_API_KEY");

      // Verify the API key was actually created in the database
      const apiKey = await prisma.apiKey.findUnique({
        where: { id: response.body.id },
      });
      expect(apiKey).not.toBeNull();
      expect(apiKey?.orgId).toBe(testOrgId);
      expect(apiKey?.scope).toBe("ORGANIZATION");
      expect(apiKey?.createdByUserId).toBeNull();
      expect(apiKey?.createdByApiKeyId).toBeNull();
    });

    it("should return 404 when creating an API key for a non-existent organization", async () => {
      const nonExistentId = randomUUID();
      const result = await makeAPICall<{ error: string }>(
        "POST",
        `/api/admin/organizations/${nonExistentId}/apiKeys`,
        {
          note: "Test API Key",
        },
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(404);
      expect(result.body.error).toContain("Organization not found");
    });

    it("should return 401 when no authorization header is provided", async () => {
      const result = await makeAPICall<{ error: string }>(
        "POST",
        `/api/admin/organizations/${testOrgId}/apiKeys`,
        {
          note: "Test API Key",
        },
      );

      expect(result.status).toBe(401);
      expect(result.body.error).toContain("Unauthorized");
    });
  });

  describe("DELETE /api/admin/organizations/[organizationId]/apiKeys/[apiKeyId]", () => {
    let testOrgId: string;
    let testApiKeyId: string;

    beforeEach(async () => {
      // Create a test organization
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const org = await prisma.organization.create({
        data: { name: uniqueOrgName, metadata: { tier: "testing", users: 5 } },
      });
      testOrgId = org.id;

      // Create a test API key for the organization
      const apiKey = await createApiKey(prisma, {
        tenant: OrganizationId(testOrgId),
        scope: OrganizationId(testOrgId),
        role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
        createdBy: "system",
        name: "Test API Key",
      });
      testApiKeyId = apiKey.id;
    });

    afterEach(async () => {
      // Clean up test organization and its API keys
      await prisma.apiKey.deleteMany({
        where: { orgId: testOrgId },
      });
      await prisma.organization
        .delete({
          where: { id: testOrgId },
        })
        .catch(() => {
          /* ignore if already deleted */
        });
    });

    it("should delete an API key with valid admin authentication", async () => {
      const response = await makeZodVerifiedAPICall(
        DeleteResponseSchema,
        "DELETE",
        `/api/admin/organizations/${testOrgId}/apiKeys/${testApiKeyId}`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
        200,
      );

      expect(response.status).toBe(200);
      expect(response.body).toMatchObject({
        success: true,
      });

      // Verify the API key was actually deleted from the database
      const apiKey = await prisma.apiKey.findUnique({
        where: { id: testApiKeyId },
      });
      expect(apiKey).toBeNull();
    });

    it("should return 404 when deleting a non-existent API key", async () => {
      const nonExistentId = randomUUID();
      const result = await makeAPICall<{ error: string }>(
        "DELETE",
        `/api/admin/organizations/${testOrgId}/apiKeys/${nonExistentId}`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(404);
      expect(result.body.error).toContain("API key not found");
    });

    it("should return 404 when deleting an API key for a non-existent organization", async () => {
      const nonExistentId = randomUUID();
      const result = await makeAPICall<{ error: string }>(
        "DELETE",
        `/api/admin/organizations/${nonExistentId}/apiKeys/${testApiKeyId}`,
        undefined,
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(result.status).toBe(404);
      expect(result.body.error).toContain("Organization not found");
    });

    it("should return 401 when no authorization header is provided", async () => {
      const result = await makeAPICall<{ error: string }>(
        "DELETE",
        `/api/admin/organizations/${testOrgId}/apiKeys/${testApiKeyId}`,
      );

      expect(result.status).toBe(401);
      expect(result.body.error).toContain("Unauthorized");
    });
  });

  describe("POST /api/admin/projects/[projectId]/transfer", () => {
    let sourceOrgId: string;
    let targetOrgId: string;
    let projectId: string;
    let userId: string;

    beforeEach(async () => {
      sourceOrgId = (
        await prisma.organization.create({
          data: { name: `Source Org ${randomUUID().substring(0, 8)}` },
        })
      ).id;
      targetOrgId = (
        await prisma.organization.create({
          data: { name: `Target Org ${randomUUID().substring(0, 8)}` },
        })
      ).id;
      projectId = (
        await prisma.project.create({
          data: {
            name: `Transfer Project ${randomUUID().substring(0, 8)}`,
            orgId: sourceOrgId,
          },
        })
      ).id;
      userId = (
        await prisma.user.create({
          data: { email: `transfer-member-${randomUUID()}@example.com` },
        })
      ).id;
      const orgMembership = await createOrgMembership(prisma, {
        orgId: sourceOrgId,
        userId,
        role: "MEMBER",
      });
      await createProjectMembership(prisma, {
        orgId: sourceOrgId,
        orgMembershipId: orgMembership.id,
        projectId,
        userId,
        role: "ADMIN",
      });
    });

    afterEach(async () => {
      await prisma.organization.deleteMany({
        where: { id: { in: [sourceOrgId, targetOrgId] } },
      });
      await prisma.user.delete({ where: { id: userId } });
    });

    it("should move the project and drop its memberships", async () => {
      const response = await makeAPICall<{
        projectId: string;
        organizationId: string;
      }>(
        "POST",
        `/api/admin/projects/${projectId}/transfer`,
        { targetOrganizationId: targetOrgId },
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        projectId,
        organizationId: targetOrgId,
      });
      await expect(
        prisma.project.findUnique({ where: { id: projectId } }),
      ).resolves.toMatchObject({ orgId: targetOrgId });
      await expect(
        prisma.projectMembership.count({ where: { projectId } }),
      ).resolves.toBe(0);
    });

    it("should be a no-op when the project is already in the target organization", async () => {
      const response = await makeAPICall<{
        projectId: string;
        organizationId: string;
      }>(
        "POST",
        `/api/admin/projects/${projectId}/transfer`,
        { targetOrganizationId: sourceOrgId },
        `Bearer ${ADMIN_API_KEY}`,
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        projectId,
        organizationId: sourceOrgId,
      });
      await expect(
        prisma.projectMembership.count({ where: { projectId } }),
      ).resolves.toBe(1);
    });

    it("should return 401 when no authorization header is provided", async () => {
      const result = await makeAPICall<{ error: string }>(
        "POST",
        `/api/admin/projects/${projectId}/transfer`,
        { targetOrganizationId: targetOrgId },
      );

      expect(result.status).toBe(401);
      await expect(
        prisma.project.findUnique({ where: { id: projectId } }),
      ).resolves.toMatchObject({ orgId: sourceOrgId });
    });
  });

  it("should return 405 for non-supported methods", async () => {
    const result = await makeAPICall<{ error: string }>(
      "PATCH",
      "/api/admin/organizations",
      undefined,
      `Bearer ${ADMIN_API_KEY}`,
    );
    expect(result.status).toBe(405);
    expect(result.body.error).toContain("Method Not Allowed");
  });
});

// Schema for organization projects list response
const OrganizationProjectsListSchema = z.object({
  projects: z.array(OrganizationProjectSchema),
});

describe("Public Organizations API", () => {
  // Create test data
  let testOrgId: string;
  let testProject1Id: string;
  let testProject2Id: string;
  let testApiKey: string;
  let testApiSecretKey: string;

  beforeAll(async () => {
    // Create a test organization
    const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
    const org = await prisma.organization.create({
      data: { name: uniqueOrgName, cloudConfig: { plan: "Team" } },
    });
    testOrgId = org.id;

    // Create test projects
    const uniqueProject1Name = `Test Project 1 ${randomUUID().substring(0, 8)}`;
    const project1 = await prisma.project.create({
      data: {
        name: uniqueProject1Name,
        orgId: testOrgId,
        metadata: { type: "test", environment: "development" },
      },
    });
    testProject1Id = project1.id;

    const uniqueProject2Name = `Test Project 2 ${randomUUID().substring(0, 8)}`;
    const project2 = await prisma.project.create({
      data: {
        name: uniqueProject2Name,
        orgId: testOrgId,
        metadata: { type: "test", environment: "production" },
      },
    });
    testProject2Id = project2.id;

    // Create an organization API key
    const keyCreator = await prisma.user.create({
      data: { email: `apikey-creator-${randomUUID()}@example.com` },
    });
    const apiKey = await createApiKey(prisma, {
      tenant: OrganizationId(testOrgId),
      scope: OrganizationId(testOrgId),
      role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
      createdBy: UserId(keyCreator.id),
      name: "Test API Key for Organizations API",
      predefinedKeys: {
        publicKey: `pk-lf-org-${randomUUID().substring(0, 8)}`,
        secretKey: `sk-lf-org-${randomUUID().substring(0, 8)}`,
      },
    });
    testApiKey = apiKey.publicKey;
    testApiSecretKey = apiKey.secretKey;
  });

  afterAll(async () => {
    // Clean up test data
    await prisma.organization.delete({
      where: {
        id: testOrgId,
      },
    });
  });

  describe("Organization Projects", () => {
    describe("GET /api/public/organizations/projects", () => {
      it("should get all organization projects with valid API key", async () => {
        const response = await makeZodVerifiedAPICall(
          OrganizationProjectsListSchema,
          "GET",
          `/api/public/organizations/projects`,
          undefined,
          createBasicAuthHeader(testApiKey, testApiSecretKey),
          200,
        );

        expect(response.status).toBe(200);
        expect(Array.isArray(response.body.projects)).toBe(true);
        expect(response.body.projects.length).toBeGreaterThanOrEqual(2);

        // Verify our test projects are in the response
        const projectIds = response.body.projects.map((p) => p.id);
        expect(projectIds).toContain(testProject1Id);
        expect(projectIds).toContain(testProject2Id);

        // Verify project structure
        const project1 = response.body.projects.find(
          (p) => p.id === testProject1Id,
        );
        expect(project1).toBeDefined();
        expect(project1?.name).toBeTruthy();
        expect(project1?.metadata).toEqual({
          type: "test",
          environment: "development",
        });
        expect(project1?.createdAt).toBeTruthy();
        expect(project1?.updatedAt).toBeTruthy();

        const project2 = response.body.projects.find(
          (p) => p.id === testProject2Id,
        );
        expect(project2).toBeDefined();
        expect(project2?.metadata).toEqual({
          type: "test",
          environment: "production",
        });
      });

      it("should return 403 when using a project-scoped API key", async () => {
        // Create a project API key
        const keyCreator = await prisma.user.create({
          data: { email: `apikey-creator-${randomUUID()}@example.com` },
        });
        const projectApiKey = await createApiKey(prisma, {
          tenant: OrganizationId(testOrgId),
          scope: ProjectId(testProject1Id),
          role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
          createdBy: UserId(keyCreator.id),
          name: "Test Project API Key",
          predefinedKeys: {
            publicKey: `pk-lf-project-${randomUUID().substring(0, 8)}`,
            secretKey: `sk-lf-project-${randomUUID().substring(0, 8)}`,
          },
        });

        const result = await makeAPICall<{ error: string }>(
          "GET",
          `/api/public/organizations/projects`,
          undefined,
          createBasicAuthHeader(
            projectApiKey.publicKey,
            projectApiKey.secretKey,
          ),
        );
        expect(result.status).toBe(403);

        // Clean up
        await prisma.apiKey.delete({
          where: {
            id: projectApiKey.id,
          },
        });
      });

      it("should return 401 when using invalid API key", async () => {
        const result = await makeAPICall<{ error: string }>(
          "GET",
          `/api/public/organizations/projects`,
          undefined,
          createBasicAuthHeader("invalid-key", "invalid-secret"),
        );
        expect(result.status).toBe(401);
      });

      it("should return 405 for non-GET methods", async () => {
        const result = await makeAPICall<{ error: string }>(
          "POST",
          `/api/public/organizations/projects`,
          { some: "data" },
          createBasicAuthHeader(testApiKey, testApiSecretKey),
        );
        expect(result.status).toBe(405);
        expect(result.body.error).toBe("Method not allowed");
      });

      it("should only return projects belonging to the organization", async () => {
        // Create another organization with projects
        const otherOrg = await prisma.organization.create({
          data: {
            name: `Other Org ${randomUUID().substring(0, 8)}`,
            cloudConfig: { plan: "Team" },
          },
        });

        const otherProject = await prisma.project.create({
          data: {
            name: `Other Project ${randomUUID().substring(0, 8)}`,
            orgId: otherOrg.id,
          },
        });

        // Get projects for our test organization
        const response = await makeZodVerifiedAPICall(
          OrganizationProjectsListSchema,
          "GET",
          `/api/public/organizations/projects`,
          undefined,
          createBasicAuthHeader(testApiKey, testApiSecretKey),
          200,
        );

        // Verify only our organization's projects are returned
        const projectIds = response.body.projects.map((p) => p.id);
        expect(projectIds).toContain(testProject1Id);
        expect(projectIds).toContain(testProject2Id);
        expect(projectIds).not.toContain(otherProject.id);

        // Clean up
        await prisma.organization.delete({
          where: {
            id: otherOrg.id,
          },
        });
      });

      it("should handle organization with no projects", async () => {
        // Create an empty organization
        const emptyOrg = await prisma.organization.create({
          data: {
            name: `Empty Org ${randomUUID().substring(0, 8)}`,
            cloudConfig: { plan: "Team" },
          },
        });

        // Create API key for empty organization
        const keyCreator = await prisma.user.create({
          data: { email: `apikey-creator-${randomUUID()}@example.com` },
        });
        const emptyOrgApiKey = await createApiKey(prisma, {
          tenant: OrganizationId(emptyOrg.id),
          scope: OrganizationId(emptyOrg.id),
          role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
          createdBy: UserId(keyCreator.id),
          name: "Test API Key for Empty Org",
          predefinedKeys: {
            publicKey: `pk-lf-empty-${randomUUID().substring(0, 8)}`,
            secretKey: `sk-lf-empty-${randomUUID().substring(0, 8)}`,
          },
        });

        const response = await makeZodVerifiedAPICall(
          OrganizationProjectsListSchema,
          "GET",
          `/api/public/organizations/projects`,
          undefined,
          createBasicAuthHeader(
            emptyOrgApiKey.publicKey,
            emptyOrgApiKey.secretKey,
          ),
          200,
        );

        expect(response.status).toBe(200);
        expect(response.body.projects).toEqual([]);

        // Clean up
        await prisma.organization.delete({
          where: {
            id: emptyOrg.id,
          },
        });
      });

      it("should handle projects with null metadata", async () => {
        // Create a project with null metadata
        const projectWithNullMetadata = await prisma.project.create({
          data: {
            name: `Null Metadata Project ${randomUUID().substring(0, 8)}`,
            orgId: testOrgId,
            // intentionally passes a plain null (not Prisma.DbNull) to mirror
            // pre-existing runtime behavior; cast keeps the fixture unchanged
            metadata: null as unknown as Prisma.NullableJsonNullValueInput,
          },
        });
        await invalidateCachedOrgApiKeys(testOrgId);

        const response = await makeZodVerifiedAPICall(
          OrganizationProjectsListSchema,
          "GET",
          `/api/public/organizations/projects`,
          undefined,
          createBasicAuthHeader(testApiKey, testApiSecretKey),
          200,
        );

        expect(response.status).toBe(200);
        const nullMetadataProject = response.body.projects.find(
          (p) => p.id === projectWithNullMetadata.id,
        );
        expect(nullMetadataProject).toBeDefined();
        expect(nullMetadataProject?.metadata).toBeNull();
      });
    });
  });

  describe("GET /api/public/organizations/apiKeys", () => {
    let testOrgId: string;
    let testApiKey: string;
    let testApiSecretKey: string;
    let secondOrgId: string;
    let secondOrgApiKey: string;
    let secondOrgApiSecretKey: string;

    beforeAll(async () => {
      // Create first test organization with API keys
      const uniqueOrgName = `Test Org ${randomUUID().substring(0, 8)}`;
      const org = await prisma.organization.create({
        data: {
          name: uniqueOrgName,
          cloudConfig: { plan: "Team" },
          metadata: {},
        },
      });
      testOrgId = org.id;

      const keyCreator = await prisma.user.create({
        data: { email: `apikey-creator-${randomUUID()}@example.com` },
      });

      // Create an organization API key for authentication
      const orgApiKey = await createApiKey(prisma, {
        tenant: OrganizationId(testOrgId),
        scope: OrganizationId(testOrgId),
        role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
        createdBy: UserId(keyCreator.id),
        name: "Org API Key for testing",
      });
      testApiKey = orgApiKey.publicKey;
      testApiSecretKey = orgApiKey.secretKey;

      // Create additional organization API keys to list
      await createApiKey(prisma, {
        tenant: OrganizationId(testOrgId),
        scope: OrganizationId(testOrgId),
        role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
        createdBy: UserId(keyCreator.id),
        name: "First test key",
      });

      await createApiKey(prisma, {
        tenant: OrganizationId(testOrgId),
        scope: OrganizationId(testOrgId),
        role: SystemRoleId("VIEWER"),
        createdBy: UserId(keyCreator.id),
        name: "Second test key",
      });

      const multiRoleKey = await createApiKey(prisma, {
        tenant: OrganizationId(testOrgId),
        scope: OrganizationId(testOrgId),
        role: SystemRoleId("INGEST"),
        createdBy: UserId(keyCreator.id),
        name: "Multiple roles key",
      });
      await assignRole(prisma, {
        tenantId: OrganizationId(testOrgId),
        principalId: ApiKeyId(multiRoleKey.id),
        roleId: SystemRoleId("VIEWER"),
        ownerId: OrganizationId(testOrgId),
        tags: [],
      });

      // Create second organization with its own API keys (for isolation test)
      const secondOrg = await prisma.organization.create({
        data: {
          name: `Second Test Org ${randomUUID().substring(0, 8)}`,
          cloudConfig: { plan: "Team" },
          metadata: {},
        },
      });
      secondOrgId = secondOrg.id;

      const secondOrgKey = await createApiKey(prisma, {
        tenant: OrganizationId(secondOrgId),
        scope: OrganizationId(secondOrgId),
        role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
        createdBy: UserId(keyCreator.id),
        name: "Second org API key",
      });
      secondOrgApiKey = secondOrgKey.publicKey;
      secondOrgApiSecretKey = secondOrgKey.secretKey;
    });

    afterAll(async () => {
      // Clean up first org
      await prisma.apiKey.deleteMany({
        where: { orgId: testOrgId },
      });
      await prisma.organization
        .delete({
          where: { id: testOrgId },
        })
        .catch(() => {
          /* ignore if already deleted */
        });

      // Clean up second org
      await prisma.apiKey.deleteMany({
        where: { orgId: secondOrgId },
      });
      await prisma.organization
        .delete({
          where: { id: secondOrgId },
        })
        .catch(() => {
          /* ignore if already deleted */
        });
    });

    it("should successfully list organization API keys with valid org API key", async () => {
      const response = await makeAPICall<z.infer<typeof ApiKeyListSchema>>(
        "GET",
        `/api/public/organizations/apiKeys`,
        undefined,
        createBasicAuthHeader(testApiKey, testApiSecretKey),
      );

      expect(response.status).toBe(200);
      ApiKeyListSchema.parse(response.body);
      expect(Array.isArray(response.body.apiKeys)).toBe(true);
      expect(response.body.apiKeys.length).toBe(4);

      // Verify the structure of returned API keys
      const apiKeys = response.body.apiKeys;
      expect(apiKeys[0]).toHaveProperty("id");
      expect(apiKeys[0]).toHaveProperty("createdAt");
      expect(apiKeys[0]).toHaveProperty("expiresAt");
      expect(apiKeys[0]).toHaveProperty("lastUsedAt");
      expect(apiKeys[0]).toHaveProperty("note");
      expect(apiKeys[0]).toHaveProperty("publicKey");
      expect(apiKeys[0]).toHaveProperty("displaySecretKey");

      // Verify note values
      for (const key of apiKeys) {
        expect(key.name).toBe(key.note);
        for (const field of [
          "secretKey",
          "hashedSecretKey",
          "fastHashedSecretKey",
          "roleAssignments",
        ]) {
          expect(key).not.toHaveProperty(field);
        }
      }
      expect(apiKeys).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "Org API Key for testing",
            role: "LEGACY_ORGANIZATION_API_KEY",
          }),
          expect.objectContaining({
            name: "First test key",
            role: "LEGACY_ORGANIZATION_API_KEY",
          }),
          expect.objectContaining({ name: "Second test key", role: "VIEWER" }),
          expect.objectContaining({
            name: "Multiple roles key",
            role: "INGEST",
          }),
        ]),
      );
      const notes = apiKeys.map((key) => key.note);
      expect(notes).toContain("Org API Key for testing");
      expect(notes).toContain("First test key");
      expect(notes).toContain("Second test key");
    });

    it("should only return API keys for authenticated organization (data isolation)", async () => {
      // Use the second org's API key to list its keys
      const response = await makeZodVerifiedAPICall(
        ApiKeyListSchema,
        "GET",
        `/api/public/organizations/apiKeys`,
        undefined,
        createBasicAuthHeader(secondOrgApiKey, secondOrgApiSecretKey),
        200,
      );

      expect(response.status).toBe(200);
      expect(response.body.apiKeys.length).toBe(1); // Only the second org's key
      expect(response.body.apiKeys[0].note).toBe("Second org API key");

      // Verify it doesn't include keys from the first org
      const notes = response.body.apiKeys.map((key) => key.note);
      expect(notes).not.toContain("Org API Key for testing");
      expect(notes).not.toContain("First test key");
      expect(notes).not.toContain("Second test key");
    });

    it("should reject request with project API key (wrong scope)", async () => {
      // Create a project and project API key
      const project = await prisma.project.create({
        data: {
          name: `Test Project ${randomUUID().substring(0, 8)}`,
          orgId: testOrgId,
        },
      });

      const keyCreator = await prisma.user.create({
        data: { email: `apikey-creator-${randomUUID()}@example.com` },
      });
      const projectApiKey = await createApiKey(prisma, {
        tenant: OrganizationId(testOrgId),
        scope: ProjectId(project.id),
        role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
        createdBy: UserId(keyCreator.id),
        name: "Project API key",
      });

      const response = await makeAPICall<{ error: string }>(
        "GET",
        `/api/public/organizations/apiKeys`,
        undefined,
        createBasicAuthHeader(projectApiKey.publicKey, projectApiKey.secretKey),
      );

      expect(response.status).toBe(403);

      // Clean up
      await prisma.apiKey.delete({
        where: { id: projectApiKey.id },
      });
      await prisma.project.delete({
        where: { id: project.id },
      });
    });

    it("should reject request with invalid API key", async () => {
      const response = await makeAPICall<{ error: string }>(
        "GET",
        `/api/public/organizations/apiKeys`,
        undefined,
        createBasicAuthHeader("invalid-public-key", "invalid-secret-key"),
      );

      expect(response.status).toBe(401);
    });

    it("should only allow GET method", async () => {
      const response = await makeAPICall<{ error: string }>(
        "POST",
        `/api/public/organizations/apiKeys`,
        {},
        createBasicAuthHeader(testApiKey, testApiSecretKey),
      );

      expect(response.status).toBe(405);
      expect(response.body.error).toContain("Method not allowed");
    });

    it("should return API keys ordered by createdAt ascending", async () => {
      const response = await makeZodVerifiedAPICall(
        ApiKeyListSchema,
        "GET",
        `/api/public/organizations/apiKeys`,
        undefined,
        createBasicAuthHeader(testApiKey, testApiSecretKey),
        200,
      );

      expect(response.status).toBe(200);
      const apiKeys = response.body.apiKeys;

      // Verify ordering by comparing timestamps
      for (let i = 0; i < apiKeys.length - 1; i++) {
        const currentDate = new Date(apiKeys[i].createdAt);
        const nextDate = new Date(apiKeys[i + 1].createdAt);
        expect(currentDate.getTime()).toBeLessThanOrEqual(nextDate.getTime());
      }
    });
  });
});
