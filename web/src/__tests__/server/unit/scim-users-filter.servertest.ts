import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextApiRequest, NextApiResponse } from "next";

const { mockCount, mockFindMany } = vi.hoisted(() => ({
  mockCount: vi.fn(),
  mockFindMany: vi.fn(),
}));

vi.mock("@langfuse/shared/src/db", () => ({
  prisma: {
    organizationMembership: {
      count: mockCount,
      findMany: mockFindMany,
    },
  },
}));

vi.mock("@langfuse/shared/src/server", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock("@/src/env.mjs", () => ({ env: {} }));
vi.mock("@langfuse/shared", () => ({ isBaseError: () => false }));
vi.mock("@/src/features/audit-logs/auditLog", () => ({ auditLog: vi.fn() }));
vi.mock("@langfuse/shared/memberships", () => ({
  createOrgMembership: vi.fn(),
}));
vi.mock("@/src/features/rbac/server/ownershipChange", () => ({
  assertValidOrgOwnershipChange: vi.fn(),
}));
vi.mock("@/src/features/ai-gateway/server/availability", () => ({
  requireGatewayEnabledForRole: vi.fn(),
}));
vi.mock("@/src/ee/features/sfdc-sync/server/sfdcService", () => ({
  getSfdcService: vi.fn(),
}));
vi.mock("@/src/features/public-api/server/writeError", () => ({
  writeScimError: vi.fn(),
}));
vi.mock("@/src/features/scim/server/scimGroups", () => ({
  writeScimErrorResponse: (
    res: { status: (code: number) => { json: (body: unknown) => void } },
    status: number,
    detail: string,
    scimType?: string,
  ) =>
    res.status(status).json({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail,
      status,
      ...(scimType ? { scimType } : {}),
    }),
}));
vi.mock("@/src/ee/features/scim/server/scimUserPayload", () => ({
  readScimUser: vi.fn(),
  requireCreateRole: vi.fn(),
  toScimUser: (u: { id: string; email: string }) => ({
    id: u.id,
    userName: u.email,
  }),
}));

import { handleScimUsersCollection } from "@/src/ee/features/scim/server/scimUsersCollection";

function makeReqRes(query: Record<string, string | string[]>) {
  const req = { method: "GET", query } as unknown as NextApiRequest;
  let statusCode = 0;
  let jsonBody: unknown;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(body: unknown) {
      jsonBody = body;
      return res;
    },
  } as unknown as NextApiResponse;
  return {
    req,
    res,
    getStatus: () => statusCode,
    getBody: () => jsonBody as Record<string, unknown>,
  };
}

const actor = { orgId: "org-1", ctx: {} } as Parameters<
  typeof handleScimUsersCollection
>[2];

describe("GET /api/public/scim/Users filter and ordering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCount.mockResolvedValue(0);
    mockFindMany.mockResolvedValue([]);
  });

  it("rejects unsupported, compound, negated, and repeated filters with 400 invalidFilter", async () => {
    for (const filter of [
      'externalId eq "123"',
      'emails.value eq "alice@example.com"',
      'not (userName eq "alice@example.com")',
      'userName eq "alice@example.com" or userName eq "bob@example.com"',
      'userName co "alice"',
      ['userName eq "alice@example.com"', 'userName eq "bob@example.com"'],
    ]) {
      const { req, res, getStatus, getBody } = makeReqRes({ filter });
      await handleScimUsersCollection(req, res, actor);

      expect(getStatus(), `filter=${JSON.stringify(filter)}`).toBe(400);
      expect(getBody().scimType).toBe("invalidFilter");
    }
    expect(mockCount).not.toHaveBeenCalled();
    expect(mockFindMany).not.toHaveBeenCalled();
  });

  it("unescapes valid quoted userName eq filters and uses deterministic orderBy", async () => {
    const { req, res, getStatus } = makeReqRes({
      filter: '  userName eq "Alice\\"Ops@Example.COM"  ',
    });
    await handleScimUsersCollection(req, res, actor);

    expect(getStatus()).toBe(200);
    expect(mockCount).toHaveBeenCalledWith({
      where: {
        user: { email: 'alice"ops@example.com' },
        orgId: "org-1",
      },
    });
    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          user: { email: 'alice"ops@example.com' },
          orgId: "org-1",
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }),
    );
  });
});
