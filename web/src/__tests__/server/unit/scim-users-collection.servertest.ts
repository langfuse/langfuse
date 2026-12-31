import { createMocks } from "node-mocks-http";
import type { NextApiRequest, NextApiResponse } from "next";
import { beforeEach, describe, expect, it, vi } from "vitest";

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

vi.mock("@/src/env.mjs", () => ({
  env: {},
}));

vi.mock("@langfuse/shared/src/server", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import {
  handleScimUsersCollection,
  parseScimUsersPagination,
} from "@/src/ee/features/scim/server/scimUsersCollection";

describe("SCIM /api/public/scim/Users pagination", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockCount.mockResolvedValue(3);
    mockFindMany.mockResolvedValue([
      {
        id: "m-1",
        user: {
          id: "u-1",
          email: "alice@example.com",
          name: "Alice",
          createdAt: new Date("2026-01-01T00:00:00.000Z"),
          updatedAt: new Date("2026-01-01T00:00:00.000Z"),
        },
      },
    ]);
  });

  it("clamps startIndex to >= 1 and count to 0..100", () => {
    expect(parseScimUsersPagination({})).toEqual({
      startIndex: 1,
      count: 100,
    });
    expect(parseScimUsersPagination({ startIndex: "-1" })).toEqual({
      startIndex: 1,
      count: 100,
    });
    expect(parseScimUsersPagination({ startIndex: "0" })).toEqual({
      startIndex: 1,
      count: 100,
    });
    expect(parseScimUsersPagination({ startIndex: "abc" })).toEqual({
      startIndex: 1,
      count: 100,
    });
    expect(parseScimUsersPagination({ count: "0" })).toEqual({
      startIndex: 1,
      count: 0,
    });
    expect(parseScimUsersPagination({ count: "-5" })).toEqual({
      startIndex: 1,
      count: 0,
    });
    expect(parseScimUsersPagination({ count: "abc" })).toEqual({
      startIndex: 1,
      count: 100,
    });
    expect(parseScimUsersPagination({ startIndex: "3", count: "250" })).toEqual(
      {
        startIndex: 3,
        count: 100,
      },
    );
  });

  it("clamps negative startIndex to skip=0 instead of failing with 500", async () => {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "GET",
      query: { startIndex: "-1", count: "10" },
    });

    await handleScimUsersCollection(req, res, {
      orgId: "org-1",
      apiKeyId: "key-1",
      ctx: {} as never,
    });

    expect(res.statusCode).toBe(200);
    expect(mockFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 0,
        take: 10,
      }),
    );
    const body = res._getJSONData();
    expect(body.startIndex).toBe(1);
    expect(body.totalResults).toBe(3);
  });

  it("returns totalResults with empty Resources when count=0 or count<0", async () => {
    for (const countQuery of ["0", "-5"]) {
      vi.clearAllMocks();
      mockCount.mockResolvedValue(3);

      const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
        method: "GET",
        query: { startIndex: "1", count: countQuery },
      });

      await handleScimUsersCollection(req, res, {
        orgId: "org-1",
        apiKeyId: "key-1",
        ctx: {} as never,
      });

      expect(res.statusCode).toBe(200);
      expect(mockFindMany).not.toHaveBeenCalled();
      expect(res._getJSONData()).toEqual({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
        totalResults: 3,
        startIndex: 1,
        itemsPerPage: 0,
        Resources: [],
      });
    }
  });
});
