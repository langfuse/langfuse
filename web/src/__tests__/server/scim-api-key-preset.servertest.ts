import { createMocks } from "node-mocks-http";
import { type NextApiRequest, type NextApiResponse } from "next";
import { randomUUID } from "crypto";

import {
  createApiKey,
  createBasicAuthHeader,
} from "@langfuse/shared/src/server";
import { prisma } from "@langfuse/shared/src/db";
import { OrganizationId, SystemRoleId, UserId } from "@langfuse/shared/rbac";

import { env } from "@/src/env.mjs";
import scimUsersRoute from "@/src/pages/api/public/scim/Users";
import scimGroupsRoute from "@/src/pages/api/public/scim/Groups";
import orgProjectsRoute from "@/src/pages/api/public/organizations/projects";

vi.mock("@/src/env.mjs", async (importOriginal) => {
  const actual = await importOriginal<{ env: typeof env }>();
  return { ...actual, env: { ...actual.env } };
});

const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group";

type Json = Record<string, unknown>;

/** callRoute runs a public route in-process, the same handlers the SCIM HTTP tests drive. */
async function callRoute(
  route: (
    req: NextApiRequest,
    res: NextApiResponse,
  ) => Promise<unknown> | unknown,
  {
    method,
    authorization,
    body,
    query,
  }: {
    method: "GET" | "POST";
    authorization: string;
    body?: unknown;
    query?: Record<string, string>;
  },
) {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method,
    headers: { authorization },
    query,
    body: body as Record<string, unknown>,
  });
  await route(req, res);
  const raw = res._getData();
  const parsed: unknown =
    typeof raw === "string" && raw.length > 0 ? JSON.parse(raw) : raw;
  return { status: res.statusCode, body: parsed as Json };
}

describe("SCIM API key preset", () => {
  const orgId = `scim-preset-${randomUUID()}`;
  const publicKey = `pk-lf-${randomUUID()}`;
  const secretKey = `sk-lf-${randomUUID()}`;
  const auth = createBasicAuthHeader(publicKey, secretKey);
  let creatorId = "";

  beforeAll(async () => {
    Object.assign(env, { API_AUTH_MIGRATION: "enforce" });
    const creator = await prisma.user.create({
      data: { email: `scim-preset-creator-${randomUUID()}@example.com` },
    });
    creatorId = creator.id;
    await prisma.organization.create({
      data: {
        id: orgId,
        name: "SCIM preset org",
        cloudConfig: { plan: "Team" },
      },
    });
    await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: OrganizationId(orgId),
      role: SystemRoleId("SCIM"),
      createdBy: UserId(creator.id),
      predefinedKeys: { publicKey, secretKey },
    });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: orgId } });
    await prisma.user.deleteMany({
      where: {
        OR: [{ id: creatorId }, { email: { startsWith: "scim-preset-" } }],
      },
    });
  });

  it("can list and create SCIM users and groups, and cannot read projects", async () => {
    const listedUsers = await callRoute(scimUsersRoute, {
      method: "GET",
      authorization: auth,
    });
    expect(listedUsers.status).toBe(200);
    expect(listedUsers.body.schemas).toContain(
      "urn:ietf:params:scim:api:messages:2.0:ListResponse",
    );

    const email = `scim-preset-${randomUUID()}@example.com`;
    const createdUser = await callRoute(scimUsersRoute, {
      method: "POST",
      authorization: auth,
      body: {
        schemas: [USER_SCHEMA],
        userName: email,
        name: { formatted: "SCIM Preset User" },
        active: true,
      },
    });
    expect(createdUser.status).toBe(201);
    expect(createdUser.body.userName).toBe(email);
    const userId = createdUser.body.id;
    expect(typeof userId).toBe("string");

    const displayName = `scim-preset-${randomUUID().slice(0, 8)}`;
    const createdGroup = await callRoute(scimGroupsRoute, {
      method: "POST",
      authorization: auth,
      body: {
        schemas: [GROUP_SCHEMA],
        displayName,
        members: [{ value: userId }],
      },
    });
    expect(createdGroup.status).toBe(201);
    expect(createdGroup.body.schemas).toEqual([GROUP_SCHEMA]);
    expect(createdGroup.body.displayName).toBe(displayName);

    const listedGroups = await callRoute(scimGroupsRoute, {
      method: "GET",
      authorization: auth,
      query: { filter: `displayName eq "${displayName}"` },
    });
    expect(listedGroups.status).toBe(200);
    expect(listedGroups.body.totalResults).toBe(1);

    const projects = await callRoute(orgProjectsRoute, {
      method: "GET",
      authorization: auth,
    });
    expect(projects.status).toBe(403);
  });
});
