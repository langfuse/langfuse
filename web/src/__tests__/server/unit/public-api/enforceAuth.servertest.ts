import { type NextApiRequest } from "next";
import { type Span } from "@opentelemetry/api";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  ForbiddenError,
  InvalidRequestError,
  LangfuseNotFoundError,
} from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  addUserToSpan,
  instrumentAsync,
  logger,
  recordIncrement,
} from "@langfuse/shared/src/server";

import { authenticator } from "@/src/features/apiKeys/server/auth/authenticator";
import { authorize } from "@/src/features/rbac/authorize";
import {
  __dangerouslySkipAuthz,
  __test,
  enforceAuth,
} from "@/src/features/public-api/server/enforceAuth";
import {
  forbiddenError,
  unauthorizedError,
  type AuthorizationContext,
  type BoundResource,
} from "@/src/features/auth/policy/types";

const { authSpan } = vi.hoisted(() => ({
  authSpan: { setAttribute: vi.fn() },
}));

vi.mock("@/src/features/apiKeys/server/auth/authenticator", () => ({
  authenticator: { authenticate: vi.fn() },
}));
vi.mock("@/src/features/rbac/authorize", () => ({ authorize: vi.fn() }));
vi.mock("@langfuse/shared/src/db", () => ({
  prisma: { project: { findUnique: vi.fn() }, $disconnect: vi.fn() },
}));
vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = await importOriginal<{
    addUserToSpan: typeof addUserToSpan;
  }>();
  return {
    addUserToSpan: vi.fn(actual.addUserToSpan),
    instrumentAsync: vi.fn(async (_ctx, callback) => callback(authSpan)),
    logger: { info: vi.fn(), warn: vi.fn() },
    recordIncrement: vi.fn(),
    redis: null,
    ClickHouseClientManager: {
      getInstance: () => ({ closeAllConnections: vi.fn() }),
    },
  };
});

const span = authSpan as unknown as Span;

const getOrgId = (ctx: AuthorizationContext, projectId?: string) =>
  __test.getOrgId(ctx, span, projectId);

const getProjectId = (ctx: AuthorizationContext, request: NextApiRequest) =>
  __test.getProjectId(ctx, request, span);

const ORG = "org_1";
const PRJ = "prj_1";

const apiKey = (
  apiKeyId: string,
  boundResource: BoundResource,
  accessAuditLogEnabled = false,
): AuthorizationContext => ({
  principal: {
    kind: "apiKey",
    apiKeyId,
    userId: null,
    isInAppAgentKey: false,
    publicKey: "pk-lf-1",
    scope: boundResource.projectId ? "PROJECT" : "ORGANIZATION",
    presentation: "privateKey",
    organizations: [
      {
        orgId: ORG,
        projectIds: [PRJ],
        organizationCreatedAt: "2026-01-01T00:00:00.000Z",
        plan: "oss",
        rateLimitOverrides: [],
        isIngestionSuspended: false,
        accessAuditLogEnabled,
        supportAccess: false,
      },
    ],
    boundResource,
  },
  policies: [],
});

const orgKey = () => apiKey("key_1", { orgId: ORG });
const projectKey = () => apiKey("key_2", { orgId: ORG, projectId: PRJ });

const adminKey = (): AuthorizationContext => ({
  principal: { kind: "admin", userId: null },
  policies: [],
});

const req = (query = {}, headers = {}, url?: string) =>
  ({ query, headers, url }) as unknown as NextApiRequest;

const basic = (username: string) => ({
  authorization: `Basic ${btoa(`${username}:sk-lf-1`)}`,
});

const rejected = (
  error: typeof ForbiddenError | typeof InvalidRequestError,
  message: string,
) => ({
  success: false,
  error: expect.objectContaining({ constructor: error, message }),
});

const forbidden = (message: string) => rejected(ForbiddenError, message);

const invalidRequest = (message: string) =>
  rejected(InvalidRequestError, message);

describe("getOrgId", () => {
  it("resolves the bound org", () => {
    expect(getOrgId(orgKey())).toEqual({ success: true, orgId: ORG });
  });
  it("resolves a project-scoped key to its own organization", () => {
    expect(getOrgId(projectKey())).toEqual({
      success: true,
      orgId: ORG,
    });
  });
  it("404s a project outside the key's organization", () => {
    expect(getOrgId(orgKey(), "foreign")).toMatchObject({
      success: false,
      error: expect.any(LangfuseNotFoundError),
    });
  });
});

describe.each(["x-langfuse-project-id", "langfuse-project-id"])(
  "getProjectId with %s",
  (projectIdHeader) => {
    it("resolves the bound project without a header", () => {
      expect(getProjectId(projectKey(), req())).toEqual({
        success: true,
        projectId: PRJ,
      });
    });
    it("resolves the bound project when the header is blank", () => {
      expect(
        getProjectId(projectKey(), req({}, { [projectIdHeader]: "" })),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("resolves an unbound principal from the header", () => {
      expect(
        getProjectId(orgKey(), req({}, { [projectIdHeader]: PRJ })),
      ).toEqual({
        success: true,
        projectId: PRJ,
      });
    });
    it("resolves when URL, header, and bound project agree", () => {
      expect(
        getProjectId(
          projectKey(),
          req({ projectId: PRJ }, { [projectIdHeader]: PRJ }),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("resolves a header agreeing with the bound project", () => {
      expect(
        getProjectId(projectKey(), req({}, { [projectIdHeader]: PRJ })),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("ignores a header disagreeing with the bound project", () => {
      expect(
        getProjectId(projectKey(), req({}, { [projectIdHeader]: "prj_2" })),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("403s a bound key whose path names another project", () => {
      const result = getProjectId(
        projectKey(),
        req({ projectId: "prj_2" }, {}, "/api/public/projects/prj_2/apiKeys"),
      );
      expect(result).toMatchObject({
        success: false,
        error: expect.any(ForbiddenError),
      });
      expect(!result.success && result.error.message).toBe(
        "The API Key is not authorized to access project 'prj_2'",
      );
    });
    it("403s a bound key whose percent-encoded path names another project", () => {
      expect(
        getProjectId(
          projectKey(),
          req(
            { projectId: "prj_2" },
            {},
            "/api/public/projects/%70rj_2/apiKeys",
          ),
        ),
      ).toMatchObject({ success: false, error: expect.any(ForbiddenError) });
    });
    it("403s a bound key whose URL project disagrees when the path is unknown", () => {
      expect(
        getProjectId(projectKey(), req({ projectId: "prj_2" })),
      ).toMatchObject({ success: false, error: expect.any(ForbiddenError) });
    });
    it("ignores a query-string project disagreeing with the bound project", () => {
      expect(
        getProjectId(
          projectKey(),
          req(
            { projectId: "llm-app" },
            {},
            "/api/public/ingestion?projectId=llm-app",
          ),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("prefers the path project over the header for an unbound key", () => {
      expect(
        getProjectId(
          orgKey(),
          req(
            { projectId: PRJ },
            { [projectIdHeader]: "prj_2" },
            `/api/public/projects/${PRJ}/apiKeys`,
          ),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("prefers the path project over the Basic auth username for an unbound key", () => {
      expect(
        getProjectId(
          orgKey(),
          req(
            { projectId: PRJ },
            basic("prj_2"),
            `/api/public/projects/${PRJ}/apiKeys`,
          ),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("ignores a bound key's header naming another project than its path", () => {
      expect(
        getProjectId(
          projectKey(),
          req(
            { projectId: PRJ },
            { [projectIdHeader]: "prj_2" },
            `/api/public/projects/${PRJ}/apiKeys`,
          ),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("ignores a bound key's header disagreeing with its Basic auth username", () => {
      expect(
        getProjectId(
          projectKey(),
          req({}, { ...basic(PRJ), [projectIdHeader]: "prj_2" }),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("prefers the header over a query-string project", () => {
      expect(
        getProjectId(
          orgKey(),
          req(
            { projectId: "llm-app" },
            { [projectIdHeader]: PRJ },
            "/api/public/ingestion?projectId=llm-app",
          ),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("falls back to a query-string project when nothing else names one", () => {
      expect(
        getProjectId(
          orgKey(),
          req({ projectId: PRJ }, {}, `/api/public/traces?projectId=${PRJ}`),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("resolves an unbound key from a Basic auth username", () => {
      expect(getProjectId(orgKey(), req({}, basic(PRJ)))).toEqual({
        success: true,
        projectId: PRJ,
      });
    });
    it("ignores a public-key Basic auth username", () => {
      expect(getProjectId(orgKey(), req({}, basic("pk-lf-1")))).toEqual({
        success: true,
        projectId: undefined,
      });
    });
    it("ignores a secret-key Basic auth username instead of echoing it", () => {
      expect(getProjectId(projectKey(), req({}, basic("sk-lf-1")))).toEqual({
        success: true,
        projectId: PRJ,
      });
    });
    it("resolves a Basic auth username agreeing with the bound project", () => {
      expect(getProjectId(projectKey(), req({}, basic(PRJ)))).toEqual({
        success: true,
        projectId: PRJ,
      });
    });
    it("403s a Basic auth username disagreeing with the bound project", () => {
      expect(getProjectId(projectKey(), req({}, basic("prj_2")))).toMatchObject(
        forbidden("The API Key is not authorized to access project 'prj_2'"),
      );
    });
    it("resolves when the Basic auth username and header agree", () => {
      expect(
        getProjectId(
          orgKey(),
          req({}, { ...basic(PRJ), [projectIdHeader]: PRJ }),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("400s when the Basic auth username and header disagree", () => {
      expect(
        getProjectId(
          orgKey(),
          req({}, { ...basic(PRJ), [projectIdHeader]: "prj_2" }),
        ),
      ).toMatchObject(
        invalidRequest(
          "Project ids from the 'langfuse-project-id' header and authorization header disagree",
        ),
      );
    });
    it("prefers the X-prefixed header when both are provided", () => {
      expect(
        getProjectId(
          orgKey(),
          req(
            {},
            {
              "x-langfuse-project-id": PRJ,
              "langfuse-project-id": "prj_2",
            },
          ),
        ),
      ).toEqual({ success: true, projectId: PRJ });
    });
    it("resolves no project when neither URL, header, nor bound project exists", () => {
      expect(getProjectId(orgKey(), req())).toEqual({
        success: true,
        projectId: undefined,
      });
    });
  },
);

describe("enforceAuth without a named project", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authorize).mockReturnValue({ success: true });
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: orgKey(),
    });
  });

  it("403s an organization key's project action", async () => {
    expect(
      await enforceAuth({ req: req(), action: "traces:read" }),
    ).toMatchObject(
      forbidden(
        "Multi-project API keys require the 'langfuse-project-id' header to select a project",
      ),
    );
  });

  it("403s an admin request naming no project", async () => {
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: adminKey(),
    });
    expect(
      await enforceAuth({
        req: req(),
        action: __dangerouslySkipAuthz,
        isAdminApiKeyAuthAllowed: true,
      }),
    ).toMatchObject(
      forbidden(
        "Multi-project API keys require the 'langfuse-project-id' header to select a project",
      ),
    );
  });

  it("scopes a skipped-authorization request to the key's organization", async () => {
    expect(
      await enforceAuth({ req: req(), action: __dangerouslySkipAuthz }),
    ).toMatchObject({ success: true, scope: { orgId: ORG, projectId: null } });
  });

  it("404s a skipped-authorization request naming a project outside the key's organizations", async () => {
    expect(
      await enforceAuth({
        req: req({}, { "langfuse-project-id": "foreign" }),
        action: __dangerouslySkipAuthz,
      }),
    ).toMatchObject({
      success: false,
      error: expect.any(LangfuseNotFoundError),
    });
  });
});

describe("enforceAuth access-audit opt-in", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authorize).mockReturnValue({ success: true });
  });

  it.each([
    ["organization", apiKey("key_1", { orgId: ORG }, true), "projects:read"],
    [
      "project",
      apiKey("key_2", { orgId: ORG, projectId: PRJ }, true),
      "traces:read",
    ],
  ] as const)(
    "carries the %s key's org opt-in onto the scope",
    async (_kind, context, action) => {
      vi.mocked(authenticator.authenticate).mockResolvedValue({
        success: true,
        context,
      });
      expect(await enforceAuth({ req: req(), action })).toMatchObject({
        success: true,
        scope: { accessAuditLogEnabled: true },
      });
    },
  );

  it("leaves the opt-in unresolved for the admin key, which carries no org", async () => {
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: adminKey(),
    });
    vi.mocked(prisma.project.findUnique).mockResolvedValue({
      orgId: ORG,
    } as Awaited<ReturnType<typeof prisma.project.findUnique>>);
    expect(
      await enforceAuth({
        req: req({}, { "x-langfuse-project-id": PRJ }),
        action: "traces:read",
        isAdminApiKeyAuthAllowed: true,
      }),
    ).toMatchObject({ success: true, scope: { accessAuditLogEnabled: null } });
  });
});

describe("enforceAuth incorrect project ids", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authorize).mockReturnValue({ success: true });
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: projectKey(),
    });
  });

  it.each([
    [
      "project_header",
      req({}, { "langfuse-project-id": "prj_2" }, "/api/public/traces"),
    ],
    [
      "project_header",
      req({}, { "x-langfuse-project-id": "prj_2" }, "/api/public/traces"),
    ],
    [
      "url_query",
      req({ projectId: "prj_2" }, {}, "/api/public/traces?projectId=prj_2"),
    ],
  ] as const)(
    "grants a project key's own project and warns about a %s naming another",
    async (source, request) => {
      expect(
        await enforceAuth({ req: request, action: "traces:read" }),
      ).toMatchObject({ success: true, scope: { projectId: PRJ } });
      expect(recordIncrement).toHaveBeenCalledWith(
        "langfuse.authz.project_id",
        1,
        { source, value: "mismatch" },
      );
      expect(authSpan.setAttribute).toHaveBeenCalledWith(
        `langfuse.authz.project_id.${source}`,
        "prj_2",
      );
      expect(authSpan.setAttribute).toHaveBeenCalledWith(
        "langfuse.authz.project_id.matches",
        false,
      );
      expect(logger.warn).toHaveBeenCalledWith(
        "Public API project ids do not match",
        expect.objectContaining({
          project_id: expect.objectContaining({
            api_key: PRJ,
            [source]: "prj_2",
            matches: false,
          }),
          public_key: "pk-lf-1",
          path: "/api/public/traces",
        }),
      );
    },
  );

  it("warns once naming each source when the header and query string both name another project", async () => {
    await enforceAuth({
      req: req(
        { projectId: "prj_3" },
        { "langfuse-project-id": "prj_2" },
        "/api/public/traces?projectId=prj_3",
      ),
      action: "traces:read",
    });
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.authz.project_id",
      1,
      { source: "project_header", value: "mismatch" },
    );
    expect(recordIncrement).toHaveBeenCalledWith(
      "langfuse.authz.project_id",
      1,
      { source: "url_query", value: "mismatch" },
    );
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("warns when an organization key's header names a project other than its path", async () => {
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: orgKey(),
    });
    expect(
      await enforceAuth({
        req: req(
          { projectId: PRJ },
          { "langfuse-project-id": "prj_2" },
          `/api/public/projects/${PRJ}/apiKeys`,
        ),
        action: "traces:read",
      }),
    ).toMatchObject({ success: true, scope: { projectId: PRJ } });
    expect(logger.warn).toHaveBeenCalledWith(
      "Public API project ids do not match",
      expect.objectContaining({
        project_id: expect.objectContaining({
          url_path: PRJ,
          project_header: "prj_2",
        }),
      }),
    );
  });

  it.each([
    ["a project key sending no project id", projectKey, req()],
    [
      "a project key's header naming its own project",
      projectKey,
      req({}, { "langfuse-project-id": PRJ }),
    ],
    [
      "a project key's query string naming its own project",
      projectKey,
      req({ projectId: PRJ }, {}, `/api/public/traces?projectId=${PRJ}`),
    ],
    [
      "an organization key's header selecting the project",
      orgKey,
      req({}, { "langfuse-project-id": PRJ }),
    ],
  ])("counts a match without warning for %s", async (_case, key, request) => {
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: key(),
    });
    await enforceAuth({ req: request, action: "traces:read" });
    expect(recordIncrement).toHaveBeenCalledTimes(4);
    expect(recordIncrement).not.toHaveBeenCalledWith(
      "langfuse.authz.project_id",
      1,
      expect.objectContaining({ value: "mismatch" }),
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("counts every request source as a match, mismatch or absent", async () => {
    await enforceAuth({
      req: req(
        { projectId: "prj_2" },
        { "langfuse-project-id": PRJ },
        "/api/public/traces?projectId=prj_2",
      ),
      action: "traces:read",
    });
    expect(vi.mocked(recordIncrement).mock.calls).toEqual([
      [
        "langfuse.authz.project_id",
        1,
        { source: "auth_header", value: "absent" },
      ],
      [
        "langfuse.authz.project_id",
        1,
        { source: "project_header", value: "match" },
      ],
      ["langfuse.authz.project_id", 1, { source: "url_path", value: "absent" }],
      [
        "langfuse.authz.project_id",
        1,
        { source: "url_query", value: "mismatch" },
      ],
    ]);
  });

  it("still refuses a project key whose path names another project", async () => {
    expect(
      await enforceAuth({
        req: req(
          { projectId: "prj_2" },
          {},
          "/api/public/projects/prj_2/apiKeys",
        ),
        action: "traces:read",
      }),
    ).toMatchObject(
      forbidden("The API Key is not authorized to access project 'prj_2'"),
    );
    expect(recordIncrement).not.toHaveBeenCalled();
  });
});

describe("enforceAuth span metadata", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: projectKey(),
    });
    vi.mocked(authorize).mockReturnValue({ success: true });
  });

  it("retains the authenticated key and resolved targets when authorization denies access", async () => {
    const denial = forbiddenError();
    vi.mocked(authorize).mockReturnValue(denial);
    const result = await enforceAuth({
      req: req(
        { projectId: "ignored-url-project" },
        { authorization: "Bearer untrusted-submitted-credential" },
        "/api/public/traces?projectId=ignored-url-project",
      ),
      action: "traces:read",
    });
    expect(result).toBe(denial);
    expect(instrumentAsync).toHaveBeenCalledWith(
      { name: "api-auth-enforce" },
      expect.any(Function),
    );
    expect(addUserToSpan).toHaveBeenNthCalledWith(
      1,
      { apiKeyId: "key_2", publicKey: "pk-lf-1" },
      authSpan,
    );
    expect(authSpan.setAttribute.mock.calls).toEqual([
      ["langfuse.authz.action", "traces:read"],
      ["langfuse.api_key.id", "key_2"],
      ["langfuse.api_key.public_key", "pk-lf-1"],
      ["langfuse.project.id", PRJ],
      ["langfuse.project.size", "unknown"],
      ["langfuse.authz.project_id.api_key", PRJ],
      ["langfuse.authz.project_id.url_query", "ignored-url-project"],
      ["langfuse.authz.project_id.matches", false],
      ["langfuse.org.id", ORG],
    ]);
  });

  it("records only the action when authentication fails", async () => {
    const failure = unauthorizedError();
    vi.mocked(authenticator.authenticate).mockResolvedValue(failure);
    expect(await enforceAuth({ req: req(), action: "traces:read" })).toBe(
      failure,
    );
    expect(addUserToSpan).not.toHaveBeenCalled();
    expect(authSpan.setAttribute.mock.calls).toEqual([
      ["langfuse.authz.action", "traces:read"],
    ]);
  });

  it.each([
    ["url_path", { projectId: PRJ }, {}],
    ["project_header", {}, { "x-langfuse-project-id": PRJ }],
  ])(
    "records an organization key's %s project target",
    async (source, query, headers) => {
      vi.mocked(authenticator.authenticate).mockResolvedValue({
        success: true,
        context: orgKey(),
      });
      const result = await enforceAuth({
        req: req(query, headers),
        action: "traces:read",
      });
      expect(result.success).toBe(true);
      expect(authSpan.setAttribute.mock.calls).toEqual([
        ["langfuse.authz.action", "traces:read"],
        ["langfuse.api_key.id", "key_1"],
        ["langfuse.api_key.public_key", "pk-lf-1"],
        ["langfuse.project.id", PRJ],
        ["langfuse.project.size", "unknown"],
        [`langfuse.authz.project_id.${source}`, PRJ],
        ["langfuse.authz.project_id.matches", true],
        ["langfuse.org.id", ORG],
      ]);
    },
  );

  it("retains a foreign project target without inventing a resolved organization", async () => {
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: orgKey(),
    });
    expect(
      await enforceAuth({
        req: req({ projectId: "foreign" }),
        action: "traces:read",
      }),
    ).toMatchObject({
      success: false,
      error: expect.any(LangfuseNotFoundError),
    });
    expect(addUserToSpan).toHaveBeenNthCalledWith(
      1,
      { apiKeyId: "key_1", publicKey: "pk-lf-1" },
      authSpan,
    );
    expect(authSpan.setAttribute.mock.calls).toEqual([
      ["langfuse.authz.action", "traces:read"],
      ["langfuse.api_key.id", "key_1"],
      ["langfuse.api_key.public_key", "pk-lf-1"],
      ["langfuse.project.id", "foreign"],
      ["langfuse.project.size", "unknown"],
      ["langfuse.authz.project_id.url_path", "foreign"],
      ["langfuse.authz.project_id.matches", true],
    ]);
  });

  it("records only the organization when an organization key has no project", async () => {
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: orgKey(),
    });
    expect(
      await enforceAuth({ req: req(), action: "traces:read" }),
    ).toMatchObject({ success: false });
    expect(authSpan.setAttribute.mock.calls).toEqual([
      ["langfuse.authz.action", "traces:read"],
      ["langfuse.api_key.id", "key_1"],
      ["langfuse.api_key.public_key", "pk-lf-1"],
      ["langfuse.org.id", ORG],
    ]);
  });

  it("records the bound organization when authorization denies an org action", async () => {
    vi.mocked(authenticator.authenticate).mockResolvedValue({
      success: true,
      context: orgKey(),
    });
    vi.mocked(authorize).mockReturnValue(forbiddenError());
    expect(
      await enforceAuth({ req: req(), action: "projects:read" }),
    ).toMatchObject({ success: false });
    expect(authSpan.setAttribute.mock.calls).toEqual([
      ["langfuse.authz.action", "projects:read"],
      ["langfuse.api_key.id", "key_1"],
      ["langfuse.api_key.public_key", "pk-lf-1"],
      ["langfuse.org.id", ORG],
    ]);
  });

  it("preserves the skip-authorization action", async () => {
    expect(
      await enforceAuth({ req: req(), action: __dangerouslySkipAuthz }),
    ).toMatchObject({ success: true });
    expect(authorize).not.toHaveBeenCalled();
    expect(authSpan.setAttribute.mock.calls).toEqual([
      ["langfuse.authz.action", __dangerouslySkipAuthz],
      ["langfuse.api_key.id", "key_2"],
      ["langfuse.api_key.public_key", "pk-lf-1"],
      ["langfuse.project.id", PRJ],
      ["langfuse.project.size", "unknown"],
      ["langfuse.authz.project_id.api_key", PRJ],
      ["langfuse.authz.project_id.matches", true],
      ["langfuse.org.id", ORG],
    ]);
  });

  it.each([false, true])(
    "records admin targets without API key metadata when project missing is %s",
    async (missing) => {
      vi.mocked(authenticator.authenticate).mockResolvedValue({
        success: true,
        context: adminKey(),
      });
      vi.mocked(prisma.project.findUnique).mockResolvedValue(
        missing
          ? null
          : ({ orgId: ORG } as Awaited<
              ReturnType<typeof prisma.project.findUnique>
            >),
      );
      const result = await enforceAuth({
        req: req({}, { "x-langfuse-project-id": PRJ }),
        action: "traces:read",
        isAdminApiKeyAuthAllowed: true,
      });
      expect(result.success).toBe(!missing);
      const expectedMetadata: unknown[] = [[{ projectId: PRJ }, authSpan]];
      if (!missing) expectedMetadata.push([{ orgId: ORG }, authSpan]);
      expect(vi.mocked(addUserToSpan).mock.calls).toEqual(expectedMetadata);
      expect(authSpan.setAttribute.mock.calls).toEqual([
        ["langfuse.authz.action", "traces:read"],
        ["langfuse.project.id", PRJ],
        ["langfuse.project.size", "unknown"],
        ["langfuse.authz.project_id.project_header", PRJ],
        ["langfuse.authz.project_id.matches", true],
        ...(missing ? [] : [["langfuse.org.id", ORG]]),
      ]);
    },
  );
});
