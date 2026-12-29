import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { z } from "zod";
import type * as PrismaClientModule from "@prisma/client";
import type * as StructuredPublicApiErrorContract from "@/src/features/public-api/server/structuredPublicApiErrorContract";
import { ServiceUnavailableError, UnauthorizedError } from "@langfuse/shared";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  type Action,
} from "@langfuse/shared/rbac";
import type { AuthorizationContext } from "@/src/features/auth/policy/types";

const {
  mockAuthenticate,
  mockIsPrismaException,
  mockRateLimitRequest,
  mockTraceException,
  mockLoggerDebug,
  mockLoggerInfo,
  mockRecordIncrement,
  mockExtractPublicApiCallerAttribution,
  mockFindOrganization,
  mockCreateStructuredPublicApiAuthError,
  mockSendStructuredPublicApiErrorResponse,
  mockEnv,
} = vi.hoisted(() => ({
  mockAuthenticate: vi.fn(),
  mockIsPrismaException: vi.fn(),
  mockRateLimitRequest: vi.fn(),
  mockTraceException: vi.fn(),
  mockLoggerDebug: vi.fn(),
  mockLoggerInfo: vi.fn(),
  mockRecordIncrement: vi.fn(),
  mockExtractPublicApiCallerAttribution: vi.fn(
    (): {
      userAgent?: string;
      sdkName?: string;
      sdkVersion?: string;
    } => ({
      userAgent: "langfuse-python/4.8.1",
      sdkName: "python",
      sdkVersion: "4.8.1",
    }),
  ),
  mockFindOrganization: vi.fn(),
  mockCreateStructuredPublicApiAuthError: vi.fn((value) => value),
  mockSendStructuredPublicApiErrorResponse: vi.fn(),
  mockEnv: {
    NODE_ENV: "test",
    NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: undefined as string | undefined,
    LANGFUSE_API_ORGANIZATION_CUTOFF_ENABLED: "false" as "true" | "false",
    LANGFUSE_API_ORGANIZATION_CUTOFF_DATE: "2026-09-16T00:00:00.000Z",
    LANGFUSE_MIGRATION_V4_WRITE_MODE: "dual" as "dual" | "events_only",
    LANGFUSE_LEGACY_INGESTION_SCORE_ONLY_ORG_CREATED_CUTOFF: undefined as
      | string
      | undefined,
    LANGFUSE_V4_CUTOFF_INGESTION: "false" as "true" | "false",
    LANGFUSE_V4_CUTOFF_PUBLIC_API: "false" as "true" | "false",
    LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS: [] as string[],
  },
}));

vi.mock("@/src/features/apiKey/authenticator", () => ({
  authenticator: { authenticate: mockAuthenticate },
}));

vi.mock("@langfuse/shared/src/db", async () => {
  const { GatewayConnectionStatus, GatewayIngestionMode, GatewayProvider } =
    await vi.importActual<typeof PrismaClientModule>("@prisma/client");
  return {
    GatewayConnectionStatus,
    GatewayIngestionMode,
    GatewayProvider,
    prisma: {
      organization: {
        findUnique: mockFindOrganization,
      },
    },
  };
});

vi.mock("@langfuse/shared/src/server", () => ({
  redis: null,
  instrumentAsync: vi.fn(async (_ctx, callback) =>
    callback({ setAttribute: vi.fn() }),
  ),
  addUserToSpan: vi.fn(),
  checkIngestionLimits: vi.fn(async () => ({ allowed: true })),
  logger: {
    debug: mockLoggerDebug,
    info: mockLoggerInfo,
    warn: vi.fn(),
    error: vi.fn(),
  },
  recordIncrement: mockRecordIncrement,
  extractPublicApiCallerAttribution: mockExtractPublicApiCallerAttribution,
  traceException: mockTraceException,
  contextWithLangfuseProps: vi.fn(() => ({})),
  ClickHouseClientManager: {
    getInstance: () => ({
      closeAllConnections: vi.fn(async () => undefined),
    }),
  },
}));

vi.mock("@/src/features/public-api/server/RateLimitService", () => ({
  RateLimitService: {
    getInstance: () => ({
      rateLimitRequest: mockRateLimitRequest,
    }),
  },
}));

vi.mock("@/src/features/public-api/server/withMiddlewares", () => ({
  isZodError: vi.fn(() => false),
}));

vi.mock(
  "@/src/features/public-api/server/structuredPublicApiErrorContract",
  () => ({
    structuredPublicApiErrorContract: "structured",
    createStructuredPublicApiAuthError: mockCreateStructuredPublicApiAuthError,
    createStructuredPublicApiRequestValidationError: vi.fn(),
    sendStructuredPublicApiErrorResponse:
      mockSendStructuredPublicApiErrorResponse,
  }),
);

vi.mock("@/src/env.mjs", () => ({ env: mockEnv }));

vi.mock("@opentelemetry/api", () => ({
  context: {
    with: vi.fn(async (_ctx, fn) => await fn()),
  },
}));

vi.mock("@/src/utils/exceptions", () => ({
  isPrismaException: mockIsPrismaException,
}));

import { createAuthedProjectAPIRoute } from "@/src/features/public-api/server/createAuthedProjectAPIRoute";

describe("createAuthedProjectAPIRoute auth error handling", () => {
  const deprecation = {
    message: "This endpoint is deprecated. Use the replacement.",
    replacement: "GET /api/public/v2/observations",
    docsUrl:
      "https://langfuse.com/docs/api-and-data-platform/features/public-api#v2",
    sunsetAt: "2026-11-16",
  };
  const validAuth = {
    scope: {
      projectId: "project-1",
      orgId: "org-1",
      organizationCreatedAt: "2026-09-16T00:00:00.000Z",
    },
  };
  const routeActions: Action[] = [
    "project:read",
    "traces:create",
    "traces:read",
    "prompts:CUD",
  ];

  /** authenticated is the authenticator's success for a project key of org-1 granted the given actions on project-1. */
  function authenticated({
    organizationCreatedAt = validAuth.scope.organizationCreatedAt,
    actions = routeActions,
  }: { organizationCreatedAt?: string; actions?: Action[] } = {}): {
    success: true;
    context: AuthorizationContext;
  } {
    return {
      success: true,
      context: {
        principal: {
          kind: "apiKey",
          apiKeyId: "api-key-1",
          publicKey: "pk-test",
          userId: null,
          isInAppAgentKey: false,
          scope: "PROJECT",
          presentation: "privateKey",
          boundResource: {
            orgId: validAuth.scope.orgId,
            projectId: validAuth.scope.projectId,
          },
          organizations: [
            {
              orgId: validAuth.scope.orgId,
              projectIds: [validAuth.scope.projectId],
              organizationCreatedAt,
              plan: "cloud:hobby",
              rateLimitOverrides: [],
              isIngestionSuspended: false,
              accessAuditLogEnabled: false,
              supportAccess: false,
            },
          ],
        },
        policies:
          actions.length === 0
            ? []
            : [
                [
                  {
                    id: "route-actions",
                    tenantId: OrganizationId(validAuth.scope.orgId),
                    roleId: SystemRoleId("ADMIN"),
                    effect: "ALLOW",
                    actions,
                    resources: [ProjectId(validAuth.scope.projectId)],
                  },
                ],
              ],
      },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockIsPrismaException.mockReturnValue(false);
    mockRateLimitRequest.mockResolvedValue({
      isRateLimited: () => false,
    });
    mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
    mockEnv.LANGFUSE_API_ORGANIZATION_CUTOFF_ENABLED = "false";
    mockEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE = "dual";
    mockEnv.LANGFUSE_LEGACY_INGESTION_SCORE_ONLY_ORG_CREATED_CUTOFF = undefined;
    mockEnv.LANGFUSE_V4_CUTOFF_INGESTION = "false";
    mockEnv.LANGFUSE_V4_CUTOFF_PUBLIC_API = "false";
    mockEnv.LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS = [];
  });

  async function callRoute(options?: {
    useStructuredErrorContract?: boolean;
    rateLimitUpgradePath?: {
      legacyEndpoint: string;
      replacementEndpoint: string;
      docsUrl: string;
    };
    mockResponseSerializationError?: boolean;
    deprecation?: typeof deprecation;
    method?: "GET" | "POST";
    isLegacyTraceWrite?: boolean;
  }) {
    const handler = createAuthedProjectAPIRoute({
      name: "Test Route",
      action: "project:read",
      querySchema: z.object({}),
      responseSchema: z.object({ ok: z.literal(true) }),
      isLegacyTraceWrite: options?.isLegacyTraceWrite,
      errorContract: options?.useStructuredErrorContract
        ? "structured"
        : undefined,
      rateLimitUpgradePath: options?.rateLimitUpgradePath,
      deprecation: options?.deprecation,
      fn: async () => ({ ok: true as const }),
    });

    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: options?.method ?? "GET",
      url: "/api/public/test",
      headers: {
        authorization: "Basic test",
        "user-agent": "langfuse-python/4.8.1",
        "x-langfuse-sdk-name": "langfuse-python",
        "x-langfuse-sdk-version": "4.8.1",
      },
      query: {},
    });

    if (options?.mockResponseSerializationError) {
      const writeJson = res.json.bind(res);
      vi.spyOn(res, "json")
        .mockImplementationOnce(() => {
          throw new RangeError("Invalid string length");
        })
        .mockImplementation((body) => writeJson(body));
    }

    await handler(req, res);

    return res;
  }

  it("rejects deprecated GET routes using cached organization data with actionable guidance", async () => {
    mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
    mockEnv.LANGFUSE_API_ORGANIZATION_CUTOFF_ENABLED = "true";
    mockAuthenticate.mockResolvedValueOnce(authenticated());

    const res = await callRoute({ deprecation });

    expect(res.statusCode).toBe(410);
    expect(res._getJSONData()).toEqual({
      error: "LEGACY_API_UNAVAILABLE_FOR_NEW_ORGANIZATION",
      message:
        "GET /api/public/test is a legacy API that is not available to organizations created on or after September 16, 2026. Migrate this request to GET /api/public/v2/observations. See the migration documentation at https://langfuse.com/docs/api-and-data-platform/features/public-api#v2.",
      requestedEndpoint: "GET /api/public/test",
      replacementEndpoint: "GET /api/public/v2/observations",
      documentationUrl:
        "https://langfuse.com/docs/api-and-data-platform/features/public-api#v2",
    });
    expect(mockRateLimitRequest).toHaveBeenCalledOnce();
    expect(mockRecordIncrement).toHaveBeenCalledWith(
      "langfuse.public_api.legacy_get_rejected",
      1,
      {
        sdkName: "python",
        sdkVersion: "4.8.1",
      },
    );
    expect(mockExtractPublicApiCallerAttribution).toHaveBeenCalledWith(
      expect.objectContaining({
        "user-agent": "langfuse-python/4.8.1",
        "x-langfuse-sdk-name": "langfuse-python",
        "x-langfuse-sdk-version": "4.8.1",
      }),
    );
    expect(mockFindOrganization).not.toHaveBeenCalled();
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      "Rejected legacy GET API request for organization created at or after cutoff",
      {
        orgId: "org-1",
        projectId: "project-1",
        apiRoute: "Test Route",
        apiPath: "GET /api/public/test",
        organizationCreatedAt: "2026-09-16T00:00:00.000Z",
        cutoff: "2026-09-16T00:00:00.000Z",
        userAgent: "langfuse-python/4.8.1",
        sdkName: "python",
        sdkVersion: "4.8.1",
      },
    );
  });

  it("keeps a caller-controlled user agent out of the rejection counter tags", async () => {
    mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
    mockEnv.LANGFUSE_API_ORGANIZATION_CUTOFF_ENABLED = "true";
    mockAuthenticate.mockResolvedValueOnce(authenticated());
    const unrecognizedClient = `curl/${"x".repeat(251)}`;
    mockExtractPublicApiCallerAttribution.mockReturnValueOnce({
      userAgent: unrecognizedClient,
    });

    const res = await callRoute({ deprecation });

    expect(res.statusCode).toBe(410);
    expect(mockRecordIncrement).toHaveBeenCalledWith(
      "langfuse.public_api.legacy_get_rejected",
      1,
      {},
    );
    expect(mockLoggerInfo).toHaveBeenCalledWith(
      "Rejected legacy GET API request for organization created at or after cutoff",
      expect.objectContaining({ userAgent: unrecognizedClient }),
    );
  });

  it("keeps deprecated GET routes available when the cutoff is disabled", async () => {
    mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
    mockAuthenticate.mockResolvedValueOnce(authenticated());

    const res = await callRoute({ deprecation });

    expect(res.statusCode).toBe(200);
    expect(mockFindOrganization).not.toHaveBeenCalled();
    expect(mockRecordIncrement.mock.calls.map(([stat]) => stat)).not.toContain(
      "langfuse.public_api.legacy_get_rejected",
    );
    expect(mockLoggerInfo).not.toHaveBeenCalled();
  });

  it("keeps deprecated GET routes available to older Cloud organizations", async () => {
    mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
    mockEnv.LANGFUSE_API_ORGANIZATION_CUTOFF_ENABLED = "true";
    mockAuthenticate.mockResolvedValueOnce(
      authenticated({ organizationCreatedAt: "2026-09-15T23:59:59.999Z" }),
    );

    const res = await callRoute({ deprecation });

    expect(res.statusCode).toBe(200);
    expect(res._getJSONData()).toEqual({ ok: true });
    expect(mockFindOrganization).not.toHaveBeenCalled();
  });

  it("exposes the route deprecation for withMiddlewares", () => {
    const handler = createAuthedProjectAPIRoute({
      name: "Test Route",
      action: "project:read",
      responseSchema: z.object({ ok: z.literal(true) }),
      deprecation,
      fn: async () => ({ ok: true as const }),
    });

    expect(handler.deprecation).toBe(deprecation);
  });

  it("does not apply the organization cutoff outside Langfuse Cloud", async () => {
    mockEnv.LANGFUSE_API_ORGANIZATION_CUTOFF_ENABLED = "true";
    mockAuthenticate.mockResolvedValueOnce(authenticated());

    const res = await callRoute({ deprecation });

    expect(res.statusCode).toBe(200);
    expect(mockFindOrganization).not.toHaveBeenCalled();
  });

  it("does not apply the organization cutoff to current GET routes", async () => {
    mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
    mockEnv.LANGFUSE_API_ORGANIZATION_CUTOFF_ENABLED = "true";
    mockAuthenticate.mockResolvedValueOnce(authenticated());

    const res = await callRoute();

    expect(res.statusCode).toBe(200);
    expect(mockFindOrganization).not.toHaveBeenCalled();
  });

  it("does not apply the organization cutoff to deprecated write routes", async () => {
    mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
    mockEnv.LANGFUSE_API_ORGANIZATION_CUTOFF_ENABLED = "true";
    mockAuthenticate.mockResolvedValueOnce(authenticated());

    const res = await callRoute({ deprecation, method: "POST" });

    expect(res.statusCode).toBe(200);
    expect(mockFindOrganization).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "preserves the required permission in 403 responses with structured=%s",
    async (useStructuredErrorContract) => {
      mockAuthenticate.mockResolvedValueOnce(authenticated({ actions: [] }));
      if (useStructuredErrorContract) {
        const contract = await vi.importActual<
          typeof StructuredPublicApiErrorContract
        >("@/src/features/public-api/server/structuredPublicApiErrorContract");
        mockCreateStructuredPublicApiAuthError.mockImplementationOnce(
          contract.createStructuredPublicApiAuthError,
        );
        mockSendStructuredPublicApiErrorResponse.mockImplementationOnce(
          contract.sendStructuredPublicApiErrorResponse,
        );
      }

      const res = await callRoute({ useStructuredErrorContract });

      expect(res.statusCode).toBe(403);
      expect(res._getJSONData()).toEqual({
        message:
          'Access denied. The "project:read" permission is required to access this resource.',
        ...(useStructuredErrorContract
          ? { code: "access_denied" }
          : { error: "ForbiddenError" }),
      });
      expect(mockAuthenticate).toHaveBeenCalledOnce();
      expect(mockRateLimitRequest).not.toHaveBeenCalled();
    },
  );

  it("returns 401 for invalid credentials", async () => {
    mockAuthenticate.mockResolvedValueOnce({
      success: false,
      error: new UnauthorizedError(
        "Invalid credentials. Confirm that you've configured the correct host.",
      ),
    });

    const res = await callRoute();

    expect(res.statusCode).toBe(401);
    expect(res._getJSONData()).toEqual({
      message:
        "Invalid credentials. Confirm that you've configured the correct host.",
      error: "UnauthorizedError",
    });
  });

  it("returns 503 when auth fails on unavailable infrastructure", async () => {
    mockAuthenticate.mockResolvedValueOnce({
      success: false,
      error: new ServiceUnavailableError(),
    });

    const res = await callRoute();

    expect(res.statusCode).toBe(503);
    expect(res._getJSONData()).toEqual({
      message: "Service Temporarily Unavailable",
      error: "ServiceUnavailableError",
    });
  });

  it("returns structured authentication errors", async () => {
    mockAuthenticate.mockResolvedValueOnce({
      success: false,
      error: new UnauthorizedError("Invalid credentials"),
    });

    await callRoute({ useStructuredErrorContract: true });

    expect(mockCreateStructuredPublicApiAuthError).toHaveBeenCalledWith({
      statusCode: 401,
      message: "Invalid credentials",
    });
    expect(mockSendStructuredPublicApiErrorResponse).toHaveBeenCalledTimes(1);
  });

  it("returns structured errors for unavailable auth infrastructure", async () => {
    mockAuthenticate.mockResolvedValueOnce({
      success: false,
      error: new ServiceUnavailableError(),
    });

    await callRoute({ useStructuredErrorContract: true });

    expect(mockCreateStructuredPublicApiAuthError).toHaveBeenCalledWith({
      statusCode: 503,
      message: "Service Temporarily Unavailable",
    });
    expect(mockSendStructuredPublicApiErrorResponse).toHaveBeenCalledTimes(1);
  });

  it("keeps the shared rate limit response for routes without upgrade guidance", async () => {
    const sendRestResponseIfLimited = vi.fn((res: NextApiResponse) => {
      res.status(429).json({ message: "rate limited" });
    });

    mockAuthenticate.mockResolvedValueOnce(authenticated());
    mockRateLimitRequest.mockResolvedValueOnce({
      isRateLimited: () => true,
      sendRestResponseIfLimited,
    });

    const res = await callRoute();

    expect(res.statusCode).toBe(429);
    expect(sendRestResponseIfLimited).toHaveBeenCalledWith(res, {
      errorContract: undefined,
      upgradePath: undefined,
    });
  });

  it("rate limits deprecated GET routes before loading the organization", async () => {
    const sendRestResponseIfLimited = vi.fn((res: NextApiResponse) => {
      res.status(429).json({ message: "rate limited" });
    });

    mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "US";
    mockEnv.LANGFUSE_API_ORGANIZATION_CUTOFF_ENABLED = "true";
    mockAuthenticate.mockResolvedValueOnce(authenticated());
    mockRateLimitRequest.mockResolvedValueOnce({
      isRateLimited: () => true,
      sendRestResponseIfLimited,
    });

    const res = await callRoute({ deprecation });

    expect(res.statusCode).toBe(429);
    expect(mockFindOrganization).not.toHaveBeenCalled();
  });

  it("passes upgrade guidance to the shared rate limit response", async () => {
    const sendRestResponseIfLimited = vi.fn((res: NextApiResponse) => {
      res.status(429).json({ message: "rate limited" });
    });
    const upgradePath = {
      legacyEndpoint: "GET /api/public/traces",
      replacementEndpoint:
        "GET /api/public/v2/observations?fromStartTime=<from>&toStartTime=<to>",
      docsUrl:
        "https://langfuse.com/docs/api-and-data-platform/features/public-api#v2",
    };

    mockAuthenticate.mockResolvedValueOnce(authenticated());
    mockRateLimitRequest.mockResolvedValueOnce({
      isRateLimited: () => true,
      sendRestResponseIfLimited,
    });

    const res = await callRoute({
      rateLimitUpgradePath: upgradePath,
    });

    expect(res.statusCode).toBe(429);
    expect(sendRestResponseIfLimited).toHaveBeenCalledWith(res, {
      errorContract: undefined,
      upgradePath,
    });
  });

  it("does not include request query or body data in debug logs", async () => {
    mockAuthenticate.mockResolvedValueOnce(authenticated());

    const handler = createAuthedProjectAPIRoute({
      name: "Sensitive Route",
      action: "project:read",
      querySchema: z.object({ token: z.string() }),
      bodySchema: z.object({
        secretKey: z.string(),
        extraHeaders: z.record(z.string(), z.string()),
      }),
      responseSchema: z.object({ ok: z.literal(true) }),
      fn: async () => ({ ok: true as const }),
    });
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "PUT",
      headers: {
        authorization: "Basic test",
      },
      query: {
        token: "SENTINEL_QUERY_TOKEN",
      },
      body: {
        secretKey: "SENTINEL_SECRET_KEY",
        extraHeaders: {
          Authorization: "Bearer SENTINEL_HEADER_TOKEN",
        },
      },
    });

    await handler(req, res);

    expect(res.statusCode).toBe(200);
    expect(mockLoggerDebug).toHaveBeenCalledExactlyOnceWith(
      "Request to route Sensitive Route projectId project-1",
    );
  });

  it("throws a 422 payload error when response serialization exceeds V8 string limits", async () => {
    mockAuthenticate.mockResolvedValueOnce(authenticated());

    await expect(
      callRoute({ mockResponseSerializationError: true }),
    ).rejects.toMatchObject({
      name: "PayloadTooLargeError",
      httpCode: 422,
      message: "Response payload is too large",
    });
  });

  it("sends a bodyless 204 when successStatusCode is 204", async () => {
    mockAuthenticate.mockResolvedValueOnce(authenticated());

    const handler = createAuthedProjectAPIRoute({
      name: "Delete Route",
      action: "prompts:CUD",
      querySchema: z.object({}),
      responseSchema: z.void(),
      successStatusCode: 204,
      fn: async () => undefined,
    });
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "DELETE",
      headers: {
        authorization: "Basic test",
      },
      query: {},
    });

    await handler(req, res);

    expect(res.statusCode).toBe(204);
    expect(res._isEndCalled()).toBe(true);
    expect(res._getData()).toBe("");
  });

  describe("legacy write rejection messages", () => {
    async function callLegacyWrite() {
      const fn = vi.fn(async () => ({ ok: true as const }));
      const handler = createAuthedProjectAPIRoute({
        name: "Create Trace (Legacy)",
        action: "traces:create",
        responseSchema: z.object({ ok: z.literal(true) }),
        rejectInEventsOnlyMode: true,
        isLegacyTraceWrite: true,
        fn,
      });
      mockAuthenticate.mockResolvedValueOnce(authenticated());
      const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
        method: "POST",
        url: "/api/public/traces",
        headers: { authorization: "Basic test" },
      });
      await handler(req, res);
      return { res, fn };
    }

    it("tells a cutoff organization to upgrade SDKs or use OTel, without events_only text", async () => {
      mockEnv.LANGFUSE_LEGACY_INGESTION_SCORE_ONLY_ORG_CREATED_CUTOFF =
        validAuth.scope.organizationCreatedAt;

      const { res, fn } = await callLegacyWrite();

      expect(res.statusCode).toBe(404);
      const { message } = res._getJSONData() as { message: string };
      expect(message).toContain(
        "no longer accepts trace or observation writes for this organization",
      );
      expect(message).toContain("Upgrade to the latest Langfuse SDKs");
      expect(message).toContain("POST /api/public/otel/v1/traces");
      expect(message).not.toContain("events_only");
      expect(fn).not.toHaveBeenCalled();
    });

    it("leaves legacy reads open for a cutoff organization", async () => {
      mockEnv.LANGFUSE_LEGACY_INGESTION_SCORE_ONLY_ORG_CREATED_CUTOFF =
        validAuth.scope.organizationCreatedAt;
      const fn = vi.fn(async () => ({ ok: true as const }));
      const handler = createAuthedProjectAPIRoute({
        name: "Get Traces",
        action: "traces:read",
        responseSchema: z.object({ ok: z.literal(true) }),
        rejectInEventsOnlyMode: true,
        fn,
      });
      mockAuthenticate.mockResolvedValueOnce(authenticated());
      const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
        method: "GET",
        url: "/api/public/traces",
        headers: { authorization: "Basic test" },
      });

      await handler(req, res);

      expect(res.statusCode).toBe(200);
      expect(fn).toHaveBeenCalledOnce();
    });

    it("returns 410 for a deprecated route and leaves v4 routes alone", async () => {
      mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
      mockEnv.LANGFUSE_V4_CUTOFF_PUBLIC_API = "true";
      mockEnv.LANGFUSE_V4_CUTOFF_INGESTION = "true";
      mockAuthenticate.mockResolvedValue(authenticated());

      const cut = await callRoute({ deprecation });
      expect(cut.statusCode).toBe(410);
      expect(cut._getJSONData()).toMatchObject({
        error: "LANGFUSE_V3_API_REMOVED",
        replacementEndpoint: deprecation.replacement,
        documentationUrl: deprecation.docsUrl,
      });

      const untouched = await callRoute();
      expect(untouched.statusCode).toBe(200);

      mockEnv.LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS = ["project-1"];
      const exempt = await callRoute({ deprecation });
      expect(exempt.statusCode).toBe(200);

      mockEnv.LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS = [];
      mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = undefined;
      const selfHosted = await callRoute({ deprecation });
      expect(selfHosted.statusCode).toBe(200);
    });

    it("cuts legacy trace writes with the ingestion switch only", async () => {
      mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
      mockEnv.LANGFUSE_V4_CUTOFF_PUBLIC_API = "true";
      mockAuthenticate.mockResolvedValue(authenticated());

      const open = await callRoute({
        method: "POST",
        isLegacyTraceWrite: true,
      });
      expect(open.statusCode).toBe(200);

      mockEnv.LANGFUSE_V4_CUTOFF_INGESTION = "true";
      const cut = await callRoute({ method: "POST", isLegacyTraceWrite: true });
      expect(cut.statusCode).toBe(410);
    });

    it("returns the 410 to a caller over the legacy rate limit", async () => {
      mockEnv.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION = "EU";
      mockEnv.LANGFUSE_V4_CUTOFF_PUBLIC_API = "true";
      mockAuthenticate.mockResolvedValue(authenticated());
      mockRateLimitRequest.mockResolvedValue({
        isRateLimited: () => true,
        sendRestResponseIfLimited: (res: NextApiResponse) =>
          res.status(429).json({ message: "rate limited" }),
      });

      const res = await callRoute({ deprecation });
      expect(res.statusCode).toBe(410);
    });

    it("keeps the events_only explanation and adds the SDK and OTel pointer", async () => {
      mockEnv.LANGFUSE_MIGRATION_V4_WRITE_MODE = "events_only";

      const { res } = await callLegacyWrite();

      expect(res.statusCode).toBe(404);
      const { message } = res._getJSONData() as { message: string };
      expect(message).toContain("Langfuse v4 events_only mode");
      expect(message).toContain("Upgrade to the latest Langfuse SDKs");
      expect(message).toContain("POST /api/public/otel/v1/traces");
    });
  });
});
