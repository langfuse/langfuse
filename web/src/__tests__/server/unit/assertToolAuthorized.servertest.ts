import { describe, expect, it } from "vitest";
import { ForbiddenError, InvalidRequestError } from "@langfuse/shared";

import { __test } from "@/src/features/mcp/server/mcpServer";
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

const permissionDenied = (action: string) =>
  new ForbiddenError(
    `Access denied. The "${action}" permission is required to access this resource.`,
  );

const projectNotFound = new ForbiddenError(
  "Project not found or this API key has no access to it.",
);

describe("assertToolAuthorized", () => {
  it("runs a project key's call in its bound project by default", () => {
    expect(assertToolAuthorized("prompts:read", projectKey, undefined)).toEqual(
      projectKey,
    );
  });

  it("denies a project key's call in another project of its organization", () => {
    expect(() =>
      assertToolAuthorized("prompts:read", projectKey, {
        projectId: "prj_2",
      }),
    ).toThrow(permissionDenied("prompts:read"));
  });

  it("denies an action the key does not hold", () => {
    expect(() =>
      assertToolAuthorized("prompts:CUD", projectKey, undefined),
    ).toThrow(permissionDenied("prompts:CUD"));
  });

  it("runs an organization key's call in the project it names", () => {
    expect(
      assertToolAuthorized("prompts:read", orgKey, {
        projectId: "prj_2",
      }),
    ).toEqual({ ...orgKey, projectId: "prj_2" });
  });

  it("asks an organization key's call for a project when it names none", () => {
    expect(() => assertToolAuthorized("prompts:read", orgKey, {})).toThrow(
      new InvalidRequestError(
        "This API key is not bound to a project. Pass `projectId`, or call `listProjects` to find one.",
      ),
    );
  });

  it("denies a project of another organization despite the project/* policy", () => {
    expect(() =>
      assertToolAuthorized("prompts:read", orgKey, {
        projectId: "prj_other_org",
      }),
    ).toThrow(projectNotFound);
  });

  it("denies the wildcard project id", () => {
    expect(() =>
      assertToolAuthorized("prompts:read", orgKey, { projectId: "*" }),
    ).toThrow(projectNotFound);
  });

  it.each([1, "", null])("rejects projectId %j", (projectId) => {
    expect(() =>
      assertToolAuthorized("prompts:read", orgKey, { projectId }),
    ).toThrow(
      new InvalidRequestError("`projectId` must be a non-empty string."),
    );
  });
});
