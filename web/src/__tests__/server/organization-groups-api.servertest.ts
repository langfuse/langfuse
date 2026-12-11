import { createMocks } from "node-mocks-http";
import { type NextApiRequest, type NextApiResponse } from "next";
import groupsRoute from "@/src/pages/api/public/organizations/groups";
import {
  createApiKey,
  createBasicAuthHeader,
} from "@langfuse/shared/src/server";
import { prisma, type Role } from "@langfuse/shared/src/db";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { setGroupRole } from "@/src/ee/features/groups/server/groupService";
import { randomUUID } from "crypto";

type GroupsResponse = {
  groups: {
    id: string;
    displayName: string;
    externalId: string | null;
    source: "SCIM" | "MANUAL";
    orgRole: Role | null;
    projectRoles: { projectId: string; role: Role }[];
  }[];
};

describe("GET /api/public/organizations/groups", () => {
  const suffix = randomUUID().substring(0, 8);
  const orgId = `org-groups-api-${suffix}`;
  const otherOrgId = `org-groups-api-other-${suffix}`;
  const publicKey = `pk-lf-org-${suffix}`;
  const secretKey = `sk-lf-org-${suffix}`;
  const auth = () => createBasicAuthHeader(publicKey, secretKey);

  const call = async <T>(method: "GET" | "POST", authorization: string) => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method,
      url: "/api/public/organizations/groups",
      headers: { authorization },
    });
    await groupsRoute(req, res);
    return {
      status: res._getStatusCode(),
      body: res._getJSONData() as T,
    };
  };

  let projectA: string;
  let projectB: string;
  let deletedProject: string;
  let scimGroup: string;
  let manualGroup: string;
  let otherOrgGroup: string;
  let keyCreatorId: string;

  const grant = (
    org: string,
    groupId: string,
    projectId: string | null,
    role: Role,
  ) =>
    prisma.$transaction((tx) =>
      setGroupRole(tx, { orgId: org, groupId, projectId, role }),
    );

  beforeAll(async () => {
    const keyCreator = await prisma.user.create({
      data: { email: `org-groups-api-${randomUUID()}@example.com` },
    });
    keyCreatorId = keyCreator.id;
    for (const id of [orgId, otherOrgId]) {
      await prisma.organization.create({
        data: { id, name: id, cloudConfig: { plan: "Team" } },
      });
    }
    await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: OrganizationId(orgId),
      role: SystemRoleId("LEGACY_ORGANIZATION_API_KEY"),
      createdBy: UserId(keyCreator.id),
      predefinedKeys: { publicKey, secretKey },
    });

    const project = (name: string) =>
      prisma.project.create({ data: { name, orgId } }).then((p) => p.id);
    projectA = await project("A");
    projectB = await project("B");
    deletedProject = await project("deleted");

    scimGroup = (
      await prisma.group.create({
        data: {
          orgId,
          displayName: "Engineering",
          externalId: "idp-eng",
          source: "SCIM",
        },
      })
    ).id;
    manualGroup = (
      await prisma.group.create({
        data: { orgId, displayName: "Auditors", source: "MANUAL" },
      })
    ).id;
    otherOrgGroup = (
      await prisma.group.create({
        data: { orgId: otherOrgId, displayName: "Other", source: "MANUAL" },
      })
    ).id;

    await grant(orgId, scimGroup, null, "VIEWER");
    await grant(orgId, scimGroup, projectA, "ADMIN");
    await grant(orgId, scimGroup, projectB, "MEMBER");
    await grant(orgId, scimGroup, deletedProject, "ADMIN");
    await grant(otherOrgId, otherOrgGroup, null, "ADMIN");

    await prisma.project.update({
      where: { id: deletedProject },
      data: { deletedAt: new Date() },
    });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({
      where: { id: { in: [orgId, otherOrgId] } },
    });
  });

  it("returns what each group of the organization grants", async () => {
    const res = await call<GroupsResponse>("GET", auth());

    expect(res.status).toBe(200);
    expect(res.body.groups.map((g) => g.id)).toEqual([manualGroup, scimGroup]);

    const scim = res.body.groups.find((g) => g.id === scimGroup)!;
    expect(scim).toMatchObject({
      displayName: "Engineering",
      externalId: "idp-eng",
      source: "SCIM",
      orgRole: "VIEWER",
    });
    expect(scim.projectRoles).toEqual(
      expect.arrayContaining([
        { projectId: projectA, role: "ADMIN" },
        { projectId: projectB, role: "MEMBER" },
      ]),
    );
    // Roles on deleted projects are not reported
    expect(scim.projectRoles).toHaveLength(2);

    expect(res.body.groups.find((g) => g.id === manualGroup)).toMatchObject({
      externalId: null,
      source: "MANUAL",
      orgRole: null,
      projectRoles: [],
    });
  });

  it("refuses a project-scoped API key", async () => {
    const projectKey = {
      publicKey: `pk-lf-${suffix}`,
      secretKey: `sk-lf-${suffix}`,
    };
    await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(projectA),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(keyCreatorId),
      predefinedKeys: projectKey,
    });

    const res = await call(
      "GET",
      createBasicAuthHeader(projectKey.publicKey, projectKey.secretKey),
    );
    expect(res.status).toBe(403);
  });
});
