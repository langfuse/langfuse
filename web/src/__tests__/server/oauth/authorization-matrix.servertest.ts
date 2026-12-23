/** @vitest-environment node */
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

import { projectRoleAccessRights, Role } from "@langfuse/shared";
import {
  createOrgMembership,
  updateOrgMembership,
} from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";

import {
  authenticateFor,
  documentClient,
  issuerFetch,
  newMember,
  signIn,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { MCP_TOOLS } from "@/src/features/mcp/server/tools";
import { apiScopeActions, MCP_SCOPES } from "@/src/features/oauth/scopes";
import { getMcpResource } from "@/src/features/oauth/server/config";
import { __dangerouslySkipAuthz } from "@/src/features/public-api/server/enforceAuth";
import { authorizeProject } from "@/src/features/rbac/authorize";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

/** TOOLS are the MCP tools that check permissions, with every action each one needs. */
const TOOLS = MCP_TOOLS.flatMap(({ definition }) =>
  definition.action === __dangerouslySkipAuthz
    ? []
    : [
        {
          name: definition.name,
          actions: [definition.action, ...(definition.additionalActions ?? [])],
        },
      ],
);

const ROLES = [Role.OWNER, Role.ADMIN, Role.MEMBER, Role.VIEWER] as const;

/**
 * TOOLS_WITHOUT_SCOPE are the MCP tools no OAuth scope reaches, so OAuth
 * clients cannot call them. A new tool fails the coverage test until it gets
 * a scope or is listed here.
 */
const TOOLS_WITHOUT_SCOPE = new Set([
  // integrations:CRUD manages the credentials of the project's media bucket.
  "getExternalMediaStorage",
  "configureMediaStorage",
  "deleteExternalMediaStorage",
  "testExternalMediaStorage",
  // feedback:create, reports:read/CUD and topics:CUD have no scope yet.
  "submitFeedback",
  "getReport",
  "getReportDocument",
  "patchReportDraft",
  "validateReport",
  "testTopicFacet",
  "createTopicFacet",
  "updateTopicFacet",
  "createLiveTopicMap",
  "createTopicSnapshot",
  "updateTopicMap",
  "refreshTopicMap",
  "deleteTopicMap",
]);

/** mcpClient is an MCP client sending a token it already has. */
async function mcpClient(accessToken: string) {
  const client = new Client({ name: "matrix", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(getMcpResource()), {
      fetch: issuerFetch,
      requestInit: { headers: { authorization: `Bearer ${accessToken}` } },
    }),
  );
  return client;
}

describe("what an OAuth token may do at MCP", () => {
  it("offers a scope for every action an MCP tool needs, except for the tools kept from OAuth clients", () => {
    const grantable = new Set<string>(apiScopeActions(MCP_SCOPES));
    const unreachable = TOOLS.filter(({ actions }) =>
      actions.some((action) => !grantable.has(action)),
    ).map(({ name }) => name);
    expect(new Set(unreachable)).toEqual(TOOLS_WITHOUT_SCOPE);
  });

  // Generated: every MCP scope for every role, against every tool. A tool may
  // run exactly when both the granted scope and the user's role allow every
  // action it needs; anything else is a mismatch, listed in the failure.
  it.each(ROLES)(
    "lets a %s's token run each tool exactly when its scope and the role both allow it",
    async (role) => {
      const { orgId, projectId } = await newMember(role);
      const client = documentClient();
      const allowedByRole = new Set<string>(projectRoleAccessRights[role]);
      const mismatches: string[] = [];
      for (const scope of MCP_SCOPES) {
        const tokens = await signIn(
          client,
          { scope, resource: getMcpResource() },
          {
            organizationId: orgId,
            access: scope.endsWith(":write") ? "write" : "read",
          },
        );
        expect(tokens.scope).toBe(scope);
        const auth = await authenticateFor(
          tokens.access_token,
          getMcpResource(),
        );
        if (!auth.success) throw auth.error;
        const allowedByScope = new Set<string>(apiScopeActions([scope]));
        for (const tool of TOOLS) {
          const expected = tool.actions.every(
            (action) => allowedByScope.has(action) && allowedByRole.has(action),
          );
          const actual = tool.actions.every(
            (action) =>
              authorizeProject(auth.context, action, projectId).success,
          );
          if (actual !== expected) {
            mismatches.push(
              `${tool.name} with ${scope}: ${actual ? "allowed" : "refused"}, expected ${expected ? "allowed" : "refused"}`,
            );
          }
        }
      }
      expect(mismatches).toEqual([]);
    },
  );

  it("follows the user's role as it changes, while the token lives", async () => {
    const { orgId, projectId, user } = await newMember(Role.ADMIN);
    const tokens = await signIn(
      documentClient(),
      { scope: "prompts:read prompts:write", resource: getMcpResource() },
      { organizationId: orgId, access: "write" },
    );
    const canWritePrompts = async () => {
      const auth = await authenticateFor(tokens.access_token, getMcpResource());
      if (!auth.success) throw auth.error;
      return authorizeProject(auth.context, "prompts:CUD", projectId).success;
    };
    const setRole = (role: Role) =>
      updateOrgMembership(prisma, { orgId, userId: user.id, role });

    expect(await canWritePrompts()).toBe(true);
    await setRole(Role.VIEWER);
    expect(await canWritePrompts()).toBe(false);
    await setRole(Role.MEMBER);
    expect(await canWritePrompts()).toBe(true);
  });

  it("refuses a tool call that names a project of another organization, even one the user belongs to", async () => {
    const { orgId, projectId, user } = await newMember(Role.OWNER);
    const other = await createOrgProjectAndApiKey();
    await createOrgMembership(prisma, {
      orgId: other.orgId,
      userId: user.id,
      role: Role.OWNER,
    });
    const tokens = await signIn(
      documentClient(),
      { scope: "prompts:read", resource: getMcpResource() },
      { organizationId: orgId, access: "read" },
    );
    const client = await mcpClient(tokens.access_token);

    const own = await client.callTool({
      name: "listPrompts",
      arguments: { projectId },
    });
    expect(own.isError).toBeFalsy();
    await expect(
      client.callTool({
        name: "listPrompts",
        arguments: { projectId: other.projectId },
      }),
    ).rejects.toThrow(/Project not found or this API key has no access/);
    await client.close();
  });
});
