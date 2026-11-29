import { describe, expect, it } from "vitest";
import { ProtocolErrorCode } from "@modelcontextprotocol/server";

import { __test } from "@/src/features/mcp/server/mcpServer";
import type { ToolDefinition } from "@/src/features/mcp/core/define-tool";
import { __dangerouslySkipAuthz } from "@/src/features/public-api/server/enforceAuth";
import {
  mockAuthContext,
  mockKeyContext,
} from "@/src/__tests__/server/mcp-auth-fixtures";

const { assertToolAuthorized } = __test;

const projectKey = mockKeyContext(
  mockAuthContext({
    orgId: "org_1",
    projectId: "prj_1",
    actions: ["prompts:read"],
    organizations: [{ orgId: "org_1", projectIds: ["prj_1", "prj_2"] }],
  }),
);

const orgKey = mockKeyContext(
  mockAuthContext({
    orgId: "org_1",
    actions: ["prompts:read"],
    organizations: [{ orgId: "org_1", projectIds: ["prj_1", "prj_2"] }],
  }),
);

const tool = (action: ToolDefinition["action"]): ToolDefinition => ({
  name: "someTool",
  description: "",
  action,
  inputSchema: { type: "object" },
});

const permissionDenied = (action: string) =>
  expect.objectContaining({
    code: ProtocolErrorCode.InvalidRequest,
    message: expect.stringContaining(
      `Access denied. The "${action}" permission is required to access this resource.`,
    ),
  }) as Error;

const projectNotFound = expect.objectContaining({
  code: ProtocolErrorCode.InvalidRequest,
  message: expect.stringContaining(
    "Project not found or this API key has no access to it.",
  ),
}) as Error;

const invalidParams = (message: string) =>
  expect.objectContaining({
    code: ProtocolErrorCode.InvalidParams,
    message: expect.stringContaining(message),
  }) as Error;

describe("assertToolAuthorized", () => {
  it("runs a project key's call in its bound project by default", () => {
    expect(
      assertToolAuthorized(tool("prompts:read"), projectKey, undefined),
    ).toEqual(projectKey);
  });

  it("denies a project key's call in another project of its organization", () => {
    expect(() =>
      assertToolAuthorized(tool("prompts:read"), projectKey, {
        projectId: "prj_2",
      }),
    ).toThrow(permissionDenied("prompts:read"));
  });

  it("denies an action the key does not hold", () => {
    expect(() =>
      assertToolAuthorized(tool("prompts:CUD"), projectKey, undefined),
    ).toThrow(permissionDenied("prompts:CUD"));
  });

  it("runs an organization key's call in the project it names", () => {
    expect(
      assertToolAuthorized(tool("prompts:read"), orgKey, {
        projectId: "prj_2",
      }),
    ).toEqual({ ...orgKey, projectId: "prj_2" });
  });

  it("asks an organization key's call for a project when it names none", () => {
    expect(() =>
      assertToolAuthorized(tool("prompts:read"), orgKey, {}),
    ).toThrow(invalidParams("Pass `projectId`"));
  });

  it("denies a project of another organization despite the project/* policy", () => {
    expect(() =>
      assertToolAuthorized(tool("prompts:read"), orgKey, {
        projectId: "prj_other_org",
      }),
    ).toThrow(projectNotFound);
  });

  it("denies the wildcard project id", () => {
    expect(() =>
      assertToolAuthorized(tool("prompts:read"), orgKey, { projectId: "*" }),
    ).toThrow(projectNotFound);
  });

  it.each([1, "", null])("rejects projectId %j", (projectId) => {
    expect(() =>
      assertToolAuthorized(tool("prompts:read"), orgKey, { projectId }),
    ).toThrow(invalidParams("`projectId` must be a non-empty string"));
  });

  it("passes a tool that skips authz without a project", () => {
    expect(
      assertToolAuthorized(tool(__dangerouslySkipAuthz), orgKey, {}),
    ).toEqual(orgKey);
  });
});
