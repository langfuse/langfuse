import { describe, expect, it, vi } from "vitest";

import { ForbiddenError, UnauthorizedError } from "@langfuse/shared";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  type ProjectAction,
} from "@langfuse/shared/rbac";
import { type Prisma } from "@langfuse/shared/src/db";

import {
  __dangerouslySkipAuthz,
  authorizeResource,
  type ApiAction,
} from "@/src/features/public-api/server/enforceAuth";
import { authorizeProtectedLabelMutation } from "@/src/features/prompts/server/utils/authorizeProtectedLabelMutation";
import { type Policy } from "@/src/features/rbac/types";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";

const PRJ = "prj_1";
const OTHER_PRJ = "prj_other";
const ORG = "org_1";

const allowPrompts: Policy = {
  id: "system/LEGACY_PROJECT_API_KEY:project",
  tenantId: OrganizationId(ORG),
  roleId: SystemRoleId("LEGACY_PROJECT_API_KEY"),
  actions: ["prompts:read"] as ProjectAction[] as never,
  resources: [ProjectId("*")],
  effect: "ALLOW",
};

const authContext = (policies: Policy[]): AuthorizationContext => ({
  principal: {
    kind: "apiKey",
    apiKeyId: "key_1",
    userId: null,
    isInAppAgentKey: false,
    publicKey: "pk-lf-1",
    scope: "PROJECT",
    presentation: "privateKey",
    organizations: [
      {
        orgId: ORG,
        projectIds: [PRJ],
        organizationCreatedAt: "2026-01-01T00:00:00.000Z",
        plan: "oss",
        rateLimitOverrides: [],
        isIngestionSuspended: false,
      },
    ],
    boundResource: { orgId: ORG, projectId: PRJ },
  },
  policies: [policies],
});

const adminContext = (): AuthorizationContext => ({
  principal: { kind: "admin", userId: null },
  policies: [
    [
      {
        ...allowPrompts,
        id: "system/OWNER:project",
        tenantId: OrganizationId("*"),
        roleId: SystemRoleId("OWNER"),
      },
    ],
  ],
});

const params = (
  action: ApiAction,
  ctx: AuthorizationContext | undefined,
  projectId = PRJ,
) => ({ ctx, action, resource: { projectId } });

describe("authorizeResource", () => {
  it("denies when the context lacks the item's action", () => {
    expect(
      authorizeResource(params("prompts:CUD", authContext([allowPrompts]))),
    ).toMatchObject({ success: false, error: expect.any(ForbiddenError) });
  });

  it("allows when the context holds the item's action", () => {
    expect(
      authorizeResource(params("prompts:read", authContext([allowPrompts]))),
    ).toEqual({ success: true });
  });

  it("denies a project none of the principal's organizations owns, even under a project wildcard, while an admin still passes", () => {
    expect(
      authorizeResource(
        params("prompts:read", authContext([allowPrompts]), OTHER_PRJ),
      ),
    ).toMatchObject({ success: false, error: expect.any(ForbiddenError) });
    expect(
      authorizeResource(params("prompts:read", adminContext(), OTHER_PRJ)),
    ).toEqual({ success: true });
  });

  it("passes an ungated item, with or without context", () => {
    expect(
      authorizeResource(params(__dangerouslySkipAuthz, authContext([]))),
    ).toEqual({ success: true });
    expect(
      authorizeResource(params(__dangerouslySkipAuthz, undefined)),
    ).toEqual({ success: true });
  });

  it("denies a gated item without context", () => {
    expect(authorizeResource(params("prompts:CUD", undefined))).toMatchObject({
      success: false,
      error: expect.any(UnauthorizedError),
    });
  });
});

describe("authorizeProtectedLabelMutation", () => {
  const setup = () => {
    const findApiKey = vi.fn().mockResolvedValue({
      isInAppAgentKey: true,
      createdByUserId: "missing-user",
    });
    return {
      findApiKey,
      params: {
        prisma: {
          promptProtectedLabels: {
            findMany: vi.fn().mockResolvedValue([{ label: "production" }]),
          },
          apiKey: { findUnique: findApiKey },
          user: { findUnique: vi.fn().mockResolvedValue(null) },
        } as unknown as Prisma.TransactionClient,
        context: {
          projectId: PRJ,
          orgId: ORG,
          apiKeyId: "key_1",
          accessLevel: "project" as const,
        },
        ctx: authContext([
          { ...allowPrompts, actions: ["promptProtectedLabels:CUD"] },
        ]),
        labelsToCheck: ["production"],
        forbiddenErrorMessage: "Cannot change protected labels",
      },
    };
  };

  it("denies an in-app agent key whose creator cannot mutate protected labels", async () => {
    const { params } = setup();
    await expect(authorizeProtectedLabelMutation(params)).rejects.toMatchObject(
      {
        httpCode: 403,
        message:
          "Cannot change protected labels\n\n Protected labels are: production",
      },
    );
  });

  it("allows an ordinary key the policy permits", async () => {
    const { params, findApiKey } = setup();
    findApiKey.mockResolvedValueOnce({ isInAppAgentKey: false });
    await expect(
      authorizeProtectedLabelMutation(params),
    ).resolves.toBeUndefined();
    expect(findApiKey).toHaveBeenCalledTimes(1);
  });

  it("keeps the policy decision ahead of creator lookups", async () => {
    const { params, findApiKey } = setup();
    await expect(
      authorizeProtectedLabelMutation({ ...params, ctx: authContext([]) }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(findApiKey).not.toHaveBeenCalled();
  });

  it("propagates creator lookup failures", async () => {
    const { params, findApiKey } = setup();
    const error = new Error("database unavailable");
    findApiKey.mockRejectedValueOnce(error);
    await expect(authorizeProtectedLabelMutation(params)).rejects.toBe(error);
  });
});
