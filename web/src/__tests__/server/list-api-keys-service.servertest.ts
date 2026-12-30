import { v4 as uuidv4 } from "uuid";

import { type Role } from "@langfuse/shared";
import { prisma, type SystemRole } from "@langfuse/shared/src/db";
import {
  createOrgMembership,
  createProjectMembership,
} from "@langfuse/shared/memberships";
import { createApiKey } from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { TRPCError } from "@trpc/server";

import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { listApiKeys } from "@/src/features/apiKeys/server/listApiKeys";
import { adminContext } from "@/src/features/auth/policy/contextResolver";
import { type ServerContext } from "@/src/features/context/server";
import { withAuthorizationContext } from "@/src/features/context/withAuthorizationContext";
import { withPrisma } from "@/src/features/context/withPrisma";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const allScopes = ["ORGANIZATION", "PROJECT", "USER"] as const;

describe("listApiKeys", () => {
  it("shows an org admin every key in the org", async () => {
    const org = await createOrgWithKeys();
    const ctx = asUser(org.alice.id, org, { orgRole: "OWNER" });

    const { apiKeys, totalCount } = await listApiKeys({
      ctx,
      input: { orgId: org.id, scopes: [...allScopes] },
    });

    expect(apiKeys.map((key) => key.id)).toEqual([
      org.keys.org,
      org.keys.alpha,
      org.keys.beta,
      org.keys.alice,
      org.keys.bob,
    ]);
    expect(totalCount).toBe(5);
  });

  it("shows a project admin only their projects' keys and their own user keys", async () => {
    const org = await createOrgWithKeys();
    const ctx = asUser(org.bob.id, org, {
      orgRole: "NONE",
      projectRoles: { alpha: "ADMIN" },
    });

    const service = await listApiKeys({
      ctx,
      input: { orgId: org.id, scopes: ["ORGANIZATION", "PROJECT"] },
    });
    const user = await listApiKeys({
      ctx,
      input: { orgId: org.id, scopes: ["USER"] },
    });

    expect(service.apiKeys.map((key) => key.id)).toEqual([org.keys.alpha]);
    expect(user.apiKeys.map((key) => key.id)).toEqual([org.keys.bob]);
  });

  it("shows a project member, who only holds apiKeys:read, their project's keys", async () => {
    const org = await createOrgWithKeys();
    const ctx = asUser(org.bob.id, org, {
      orgRole: "NONE",
      projectRoles: { alpha: "MEMBER" },
    });

    const { apiKeys } = await listApiKeys({
      ctx,
      input: { orgId: org.id, scopes: ["ORGANIZATION", "PROJECT"] },
    });

    expect(apiKeys.map((key) => key.id)).toEqual([org.keys.alpha]);
  });

  it("shows a member without apiKeys:read only their own user keys", async () => {
    const org = await createOrgWithKeys();
    const ctx = asUser(org.alice.id, org, { orgRole: "VIEWER" });

    const { apiKeys, totalCount } = await listApiKeys({
      ctx,
      input: { orgId: org.id, scopes: [...allScopes] },
    });

    expect(apiKeys.map((key) => key.id)).toEqual([org.keys.alice]);
    expect(totalCount).toBe(1);
  });

  it("shows nothing of an org the caller does not belong to", async () => {
    const org = await createOrgWithKeys();
    const other = await createOrgWithKeys();
    const ctx = asUser(other.alice.id, other, { orgRole: "OWNER" });

    const { apiKeys, totalCount } = await listApiKeys({
      ctx,
      input: { orgId: org.id, scopes: [...allScopes] },
    });

    expect(apiKeys).toEqual([]);
    expect(totalCount).toBe(0);
  });

  it("leaves out in-app agent and gateway keys unless gateway keys are asked for", async () => {
    const org = await createOrgWithKeys();
    const inAppAgentKey = await createKey(org.id, OrganizationId(org.id), {
      isInAppAgentKey: true,
    });
    const gatewayKey = await createKey(org.id, UserId(org.alice.id), {
      role: "AI_GATEWAY_INFERENCE",
    });
    const ctx = asUser(org.alice.id, org, { orgRole: "OWNER" });

    const defaultIds = await listedIds(ctx, org.id);
    const withGatewayIds = await listedIds(ctx, org.id, {
      includeGatewayKeys: true,
    });

    expect(defaultIds).not.toContain(gatewayKey);
    expect(defaultIds).not.toContain(inAppAgentKey);
    expect(withGatewayIds).toContain(gatewayKey);
    expect(withGatewayIds).not.toContain(inAppAgentKey);
  });

  it("narrows project keys to one project", async () => {
    const org = await createOrgWithKeys();

    const { apiKeys } = await listApiKeys({
      ctx: withPrisma(adminContext()),
      input: { orgId: org.id, scopes: ["PROJECT"], projectId: org.beta },
    });

    expect(apiKeys.map((key) => key.id)).toEqual([org.keys.beta]);
  });

  it("pages through the sorted keys and counts them all", async () => {
    const org = await createOrgWithKeys();
    const ctx = asUser(org.alice.id, org, { orgRole: "OWNER" });

    const first = await listApiKeys({
      ctx,
      input: { orgId: org.id, scopes: [...allScopes], page: 0, limit: 2 },
    });
    const last = await listApiKeys({
      ctx,
      input: { orgId: org.id, scopes: [...allScopes], page: 2, limit: 2 },
    });

    expect(first.apiKeys.map((key) => key.id)).toEqual([
      org.keys.org,
      org.keys.alpha,
    ]);
    expect(last.apiKeys.map((key) => key.id)).toEqual([org.keys.bob]);
    expect(first.totalCount).toBe(5);
    expect(last.totalCount).toBe(5);
  });

  it("filters and searches within the keys the caller may see and counts only matches", async () => {
    const org = await createOrgWithKeys();
    const nameContains = (value: string) => [
      {
        column: "name",
        type: "string" as const,
        operator: "contains" as const,
        value,
      },
    ];

    const admin = await listApiKeys({
      ctx: asUser(org.alice.id, org, { orgRole: "OWNER" }),
      input: {
        orgId: org.id,
        scopes: [...allScopes],
        searchQuery: "alpha",
      },
    });
    const projectAdmin = await listApiKeys({
      ctx: asUser(org.bob.id, org, {
        orgRole: "NONE",
        projectRoles: { alpha: "ADMIN" },
      }),
      input: {
        orgId: org.id,
        scopes: [...allScopes],
        filter: nameContains("-"),
      },
    });

    expect(admin.apiKeys.map((key) => key.id)).toEqual([org.keys.alpha]);
    expect(admin.totalCount).toBe(1);
    expect(projectAdmin.apiKeys.map((key) => key.id)).toEqual([
      org.keys.alpha,
      org.keys.bob,
    ]);
    expect(projectAdmin.totalCount).toBe(2);
  });

  it("sorts by a requested column before the default order", async () => {
    const org = await createOrgWithKeys();
    const ctx = asUser(org.alice.id, org, { orgRole: "OWNER" });

    const { apiKeys } = await listApiKeys({
      ctx,
      input: {
        orgId: org.id,
        scopes: [...allScopes],
        orderBy: { column: "name", order: "DESC" },
      },
    });

    expect(apiKeys.map((key) => key.name)).toEqual([
      "e-bob",
      "d-alice",
      "c-org",
      "b-beta",
      "a-alpha",
    ]);
  });

  it("returns what the tables show for each key", async () => {
    const org = await createOrgWithKeys();
    const ctx = asUser(org.alice.id, org, { orgRole: "OWNER" });

    const { apiKeys } = await listApiKeys({
      ctx,
      input: { orgId: org.id, scopes: ["PROJECT", "USER"] },
    });

    expect(apiKeys.find((key) => key.id === org.keys.alpha)).toMatchObject({
      name: "a-alpha",
      scope: "PROJECT",
      project: { id: org.alpha, name: "Alpha" },
      role: "VIEWER",
      user: null,
      createdByUser: { id: org.alice.id, name: "Alice" },
    });
    expect(apiKeys.find((key) => key.id === org.keys.bob)).toMatchObject({
      scope: "USER",
      project: null,
      user: { id: org.bob.id, name: "Bob" },
    });
  });
});

describe("apiKeys.list", () => {
  it("lists one page of the caller's visible keys", async () => {
    const org = await createOrgWithKeys();
    const caller = callerFor(org.alice.id, org, { orgRole: "OWNER" });

    const { apiKeys, totalCount } = await caller.apiKeys.list({
      orgId: org.id,
      scopes: ["ORGANIZATION", "PROJECT"],
      page: 0,
      limit: 2,
    });

    expect(apiKeys.map((key) => key.id)).toEqual([
      org.keys.org,
      org.keys.alpha,
    ]);
    expect(totalCount).toBe(3);
  });

  it("starts at the first page when no page is given", async () => {
    const org = await createOrgWithKeys();
    const caller = callerFor(org.alice.id, org, { orgRole: "OWNER" });

    const { apiKeys } = await caller.apiKeys.list({
      orgId: org.id,
      scopes: ["ORGANIZATION", "PROJECT"],
      limit: 2,
    });

    expect(apiKeys.map((key) => key.id)).toEqual([
      org.keys.org,
      org.keys.alpha,
    ]);
  });

  it("caps each user key by the permissions its owner holds", async () => {
    const org = await createOrgWithKeys();
    await createOrgMembership(prisma, {
      orgId: org.id,
      userId: org.bob.id,
      role: "VIEWER",
    });
    const adminKey = await createKey(org.id, UserId(org.bob.id), {
      role: "ADMIN",
    });
    const caller = callerFor(org.alice.id, org, { orgRole: "OWNER" });

    const { apiKeys } = await caller.apiKeys.list({
      orgId: org.id,
      scopes: ["USER"],
    });
    const effectiveActions = apiKeys.find(
      (key) => key.id === adminKey,
    )?.effectiveActions;

    expect(effectiveActions).toContain("organizationSettings:read");
    expect(effectiveActions).not.toContain("organizationMembers:CUD");
  });

  it("counts project actions the owner holds through one project's role", async () => {
    const org = await createOrgWithKeys();
    const membership = await createOrgMembership(prisma, {
      orgId: org.id,
      userId: org.bob.id,
      role: "VIEWER",
    });
    await createProjectMembership(prisma, {
      orgId: org.id,
      orgMembershipId: membership.id,
      projectId: org.beta,
      userId: org.bob.id,
      role: "ADMIN",
    });
    const adminKey = await createKey(org.id, UserId(org.bob.id), {
      role: "ADMIN",
    });
    const caller = callerFor(org.alice.id, org, { orgRole: "OWNER" });

    const { apiKeys } = await caller.apiKeys.list({
      orgId: org.id,
      scopes: ["USER"],
    });
    const effectiveActions = apiKeys.find(
      (key) => key.id === adminKey,
    )?.effectiveActions;

    expect(effectiveActions).toContain("apiKeys:CUD");
    expect(effectiveActions).not.toContain("organizationMembers:CUD");
  });

  it("caps a user key to nothing once its owner has left and leaves service keys uncapped", async () => {
    const org = await createOrgWithKeys();
    const caller = callerFor(org.alice.id, org, { orgRole: "OWNER" });

    const { apiKeys } = await caller.apiKeys.list({
      orgId: org.id,
      scopes: ["ORGANIZATION", "USER"],
    });

    expect(
      apiKeys.find((key) => key.id === org.keys.bob)?.effectiveActions,
    ).toEqual([]);
    const orgKey = apiKeys.find((key) => key.id === org.keys.org);
    expect(orgKey).toBeDefined();
    expect(orgKey?.effectiveActions).toBeUndefined();
  });

  it("rejects a secret key in the search text or a filter value", async () => {
    const org = await createOrgWithKeys();
    const caller = callerFor(org.alice.id, org, { orgRole: "OWNER" });

    await expect(
      caller.apiKeys.list({
        orgId: org.id,
        scopes: ["ORGANIZATION"],
        searchQuery: "sk-lf-1234",
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      caller.apiKeys.list({
        orgId: org.id,
        scopes: ["ORGANIZATION"],
        filter: [
          {
            column: "name",
            type: "string",
            operator: "contains",
            value: "sk-lf-1234",
          },
        ],
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });

  it("rejects a caller outside the organization", async () => {
    const org = await createOrgWithKeys();
    const other = await createOrgWithKeys();
    const caller = callerFor(other.alice.id, other, { orgRole: "OWNER" });

    await expect(
      caller.apiKeys.list({ orgId: org.id, scopes: ["ORGANIZATION"] }),
    ).rejects.toThrow(TRPCError);
  });
});

/** createOrgWithKeys creates an org with projects Alpha and Beta, users Alice and Bob, and one key of each kind */
async function createOrgWithKeys() {
  const org = await prisma.organization.create({
    data: { id: uuidv4(), name: "list-api-keys" },
  });
  const [alpha, beta] = await Promise.all([
    createProject(org.id, "Alpha"),
    createProject(org.id, "Beta"),
  ]);
  const [alice, bob] = await Promise.all([
    createUser("Alice"),
    createUser("Bob"),
  ]);
  const createdBy = UserId(alice.id);
  const keys = {
    org: await createKey(org.id, OrganizationId(org.id), {
      name: "c-org",
      createdBy,
    }),
    beta: await createKey(org.id, ProjectId(beta), {
      name: "b-beta",
      createdBy,
    }),
    alpha: await createKey(org.id, ProjectId(alpha), {
      name: "a-alpha",
      createdBy,
    }),
    bob: await createKey(org.id, UserId(bob.id), { name: "e-bob" }),
    alice: await createKey(org.id, UserId(alice.id), { name: "d-alice" }),
  };
  return { id: org.id, alpha, beta, alice, bob, keys };
}

async function createProject(orgId: string, name: string) {
  const { id } = await prisma.project.create({
    data: { id: uuidv4(), name, orgId },
  });
  return id;
}

async function createUser(name: string) {
  return prisma.user.create({
    data: { id: uuidv4(), name, email: `list-api-keys-${uuidv4()}@test.com` },
  });
}

/** createKey creates a key on the scope, a viewer by default */
async function createKey(
  orgId: string,
  scope: Parameters<typeof createApiKey>[1]["scope"],
  {
    name,
    role = "VIEWER",
    createdBy = "system",
    isInAppAgentKey,
  }: {
    name?: string;
    role?: SystemRole;
    createdBy?: Parameters<typeof createApiKey>[1]["createdBy"];
    isInAppAgentKey?: boolean;
  },
) {
  const { id } = await createApiKey(prisma, {
    tenant: OrganizationId(orgId),
    scope,
    role: SystemRoleId(role),
    createdBy,
    name,
    isInAppAgentKey,
  });
  return id;
}

/** asUser is a signed-in user's context with an org role and per-project roles */
function asUser(
  userId: string,
  org: TestOrg,
  roles: PersonaRoles,
): ServerContext {
  return withAuthorizationContext({ prisma }, sessionFor(userId, org, roles));
}

function callerFor(userId: string, org: TestOrg, roles: PersonaRoles) {
  const session = sessionFor(userId, org, roles);
  return appRouter.createCaller({
    ...createInnerTRPCContext({ session, headers: {} }),
    prisma,
  });
}

/** sessionFor is a session listing both of the org's projects with the persona's roles */
function sessionFor(
  userId: string,
  org: TestOrg,
  { orgRole, projectRoles = {} }: PersonaRoles,
) {
  return createSession({
    user: { id: userId },
    organizations: [
      {
        id: org.id,
        role: orgRole,
        projects: [
          { id: org.alpha, role: projectRoles.alpha },
          { id: org.beta, role: projectRoles.beta },
        ],
      },
    ],
  });
}

async function listedIds(
  ctx: ServerContext,
  orgId: string,
  options: { includeGatewayKeys?: boolean } = {},
) {
  const { apiKeys } = await listApiKeys({
    ctx,
    input: { orgId, scopes: [...allScopes], ...options },
  });
  return apiKeys.map((key) => key.id);
}

type TestOrg = Awaited<ReturnType<typeof createOrgWithKeys>>;

/** PersonaRoles is a caller's org role and their roles on Alpha and Beta */
type PersonaRoles = {
  orgRole: Role;
  projectRoles?: { alpha?: Role; beta?: Role };
};
