import { describe, expect, it } from "vitest";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  type ProjectAction,
} from "@langfuse/shared/rbac";

import { __test } from "@/src/features/mcp/server/mcpServer";
import type { ToolDefinition } from "@/src/features/mcp/core/define-tool";
import {
  __dangerouslySkipAuthz,
  type ApiAction,
} from "@/src/features/public-api/server/enforceAuth";

import type { ServerContext } from "@/src/features/mcp/types";
import { type Policy } from "@/src/features/rbac/types";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import { ProtocolErrorCode } from "@modelcontextprotocol/server";

const { assertToolAuthorized } = __test;

const PRJ = "prj_1";

const allowPrompts: Policy = {
  id: "system/LEGACY_PROJECT_API_KEY:project",
  tenantId: OrganizationId("org_1"),
  roleId: SystemRoleId("LEGACY_PROJECT_API_KEY"),
  actions: ["prompts:read"] as ProjectAction[] as never,
  resources: [ProjectId(PRJ)],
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
        orgId: "org_1",
        projectIds: [PRJ],
        organizationCreatedAt: "2026-01-01T00:00:00.000Z",
        plan: "cloud:hobby",
        rateLimitOverrides: [],
        isIngestionSuspended: false,
      },
    ],
    boundResource: { orgId: "org_1", projectId: PRJ },
  },
  policies: [policies],
});

const serverContext = (auth: AuthorizationContext): ServerContext => ({
  projectId: PRJ,
  orgId: "org_1",
  apiKeyId: "key_1",
  accessLevel: "project",
  publicKey: "pk-lf-1",
  plan: "cloud:hobby",
  rateLimitOverrides: [],
  accessAuditLogEnabled: false,
  auth,
});

const tool = (action: ApiAction): ToolDefinition => ({
  name: "someTool",
  description: "",
  action,
  inputSchema: { type: "object" },
});

describe("assertToolAuthorized", () => {
  it("throws a formatted InvalidRequest error when the context lacks the tool's action", () => {
    expect(() =>
      assertToolAuthorized(
        tool("prompts:CUD"),
        serverContext(authContext([allowPrompts])),
      ),
    ).toThrow(
      expect.objectContaining({
        code: ProtocolErrorCode.InvalidRequest,
        message: expect.stringContaining(
          'Access denied. The "prompts:CUD" permission is required to access this resource.',
        ),
      }) as Error,
    );
  });

  it("passes when the resolved context holds the tool's action", () => {
    expect(() =>
      assertToolAuthorized(
        tool("prompts:read"),
        serverContext(authContext([allowPrompts])),
      ),
    ).not.toThrow();
  });

  it("keeps the generic permission message for an invalid wildcard target", () => {
    expect(() =>
      assertToolAuthorized(tool("prompts:read"), {
        ...serverContext(authContext([allowPrompts])),
        projectId: "*",
      }),
    ).toThrow(
      expect.objectContaining({
        code: ProtocolErrorCode.InvalidRequest,
        message: expect.stringContaining(
          "Access denied. You do not have permission to access this resource.",
        ),
      }) as Error,
    );
  });

  it("passes an ungated tool regardless of context", () => {
    expect(() =>
      assertToolAuthorized(
        tool(__dangerouslySkipAuthz),
        serverContext(authContext([])),
      ),
    ).not.toThrow();
  });
});
