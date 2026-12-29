import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type NextApiRequest, type NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";

import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  systemRoleAccessRights,
  type Action,
} from "@langfuse/shared/rbac";
import { ServiceUnavailableError } from "@langfuse/shared";
import { processEventBatch } from "@langfuse/shared/src/server";
import { type AuthorizationContext } from "@/src/features/auth/policy/types";
import handler, {
  filterBatchForEventsOnly,
} from "@/src/pages/api/public/ingestion";
import tracesHandler from "@/src/pages/api/public/traces";

const {
  enforceAuth,
  recordIncrement,
  legacyIngestionGate,
  originalProcessEventBatch,
} = vi.hoisted(() => ({
  enforceAuth: vi.fn(),
  recordIncrement: vi.fn(),
  legacyIngestionGate: {
    writeMode: "dual" as "legacy" | "dual" | "events_only",
    scoreOnlyCutoff: undefined as string | undefined,
    cloudRegion: undefined as string | undefined,
    v4CutoffIngestion: "false" as "true" | "false",
    v4CutoffExemptProjectIds: [] as string[],
  },
  originalProcessEventBatch: {
    current: undefined as typeof processEventBatch | undefined,
  },
}));

vi.mock(import("@/src/env.mjs"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    env: new Proxy(original.env, {
      get(target, property, receiver) {
        if (property === "LANGFUSE_MIGRATION_V4_WRITE_MODE") {
          return legacyIngestionGate.writeMode;
        }
        if (
          property === "LANGFUSE_LEGACY_INGESTION_SCORE_ONLY_ORG_CREATED_CUTOFF"
        ) {
          return legacyIngestionGate.scoreOnlyCutoff;
        }
        if (property === "NEXT_PUBLIC_LANGFUSE_CLOUD_REGION") {
          return legacyIngestionGate.cloudRegion;
        }
        if (property === "LANGFUSE_V4_CUTOFF_INGESTION") {
          return legacyIngestionGate.v4CutoffIngestion;
        }
        if (property === "LANGFUSE_V4_CUTOFF_EXEMPT_PROJECT_IDS") {
          return legacyIngestionGate.v4CutoffExemptProjectIds;
        }
        return Reflect.get(target, property, receiver);
      },
    }),
  };
});

vi.mock(
  import("@/src/features/public-api/server/enforceAuth"),
  async (importOriginal) => ({
    ...(await importOriginal()),
    enforceAuth,
  }),
);

vi.mock(import("@langfuse/shared/src/server"), async (importOriginal) => {
  const original = await importOriginal();
  originalProcessEventBatch.current = original.processEventBatch;
  return {
    ...original,
    processEventBatch: vi.fn(original.processEventBatch),
    recordIncrement,
  };
});

vi.mock("@/src/features/telemetry", () => ({ telemetry: vi.fn() }));
vi.mock("@/src/features/public-api/server/RateLimitService", () => ({
  RateLimitService: {
    getInstance: () => ({
      rateLimitRequest: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

/** projectContext is a project key's policy context on `project` of `org`, allowed the given actions there. */
function projectContext({
  actions = ["traces:create", "scores:save"],
  presentation = "privateKey",
}: {
  actions?: Action[];
  presentation?: "publicKey" | "privateKey";
} = {}): AuthorizationContext {
  return {
    principal: {
      kind: "apiKey",
      apiKeyId: "key",
      userId: null,
      isInAppAgentKey: false,
      publicKey: "pk-lf-test",
      scope: "PROJECT",
      presentation,
      organizations: [
        {
          orgId: "org",
          projectIds: ["project"],
          organizationCreatedAt: "2026-01-01T00:00:00.000Z",
          plan: "cloud:hobby",
          rateLimitOverrides: [],
          isIngestionSuspended: false,
          accessAuditLogEnabled: false,
          supportAccess: false,
        },
      ],
      boundResource: { orgId: "org", projectId: "project" },
    },
    policies:
      actions.length === 0
        ? []
        : [
            [
              {
                id: "ingestion-policy",
                tenantId: OrganizationId("org"),
                roleId: SystemRoleId("ADMIN"),
                actions,
                resources: [ProjectId("project")],
                effect: "ALLOW",
              },
            ],
          ],
  };
}

describe("legacy ingestion write-mode filter", () => {
  const scoreEvent = { id: "score", type: "score-create" };
  const sdkLogEvent = { id: "log", type: "sdk-log" };

  it("allows only score events in v4-only mode", () => {
    expect(
      filterBatchForEventsOnly([scoreEvent, sdkLogEvent], "events_only"),
    ).toEqual({
      batchForProcessing: [scoreEvent],
      rejectedErrors: [
        expect.objectContaining({
          id: "log",
          status: 400,
          message: "Event type not accepted",
          error: expect.stringContaining("only accepts score events"),
        }),
      ],
    });
  });

  it("points events_only rejections at the SDK upgrade, the OTel endpoint, and the write-mode bridge", () => {
    const [rejection] = filterBatchForEventsOnly(
      [sdkLogEvent],
      "events_only",
    ).rejectedErrors;

    expect(rejection.error).toContain("Upgrade to the latest Langfuse SDKs");
    expect(rejection.error).toContain("POST /api/public/otel/v1/traces");
    expect(rejection.error).toContain("LANGFUSE_MIGRATION_V4_WRITE_MODE=dual");
  });

  it("preserves sdk-log compatibility outside v4-only mode", () => {
    expect(filterBatchForEventsOnly([sdkLogEvent], null)).toEqual({
      batchForProcessing: [sdkLogEvent],
      rejectedErrors: [],
    });
  });
});

const CUTOFF = "2026-10-01T00:00:00.000Z";

const mixedBatch = [
  {
    id: "trace-event",
    timestamp: "2026-10-01T00:00:00.000Z",
    type: "trace-create",
    body: { id: "trace-id" },
  },
  {
    id: "score-event",
    timestamp: "2026-10-01T00:00:00.000Z",
    type: "score-create",
    body: { id: "score-id", name: "quality", value: 1 },
  },
  {
    id: "log-event",
    timestamp: "2026-10-01T00:00:00.000Z",
    type: "sdk-log",
    body: { log: "test" },
  },
  {
    id: "generation-event",
    timestamp: "2026-10-01T00:00:00.000Z",
    type: "generation-update",
    body: { id: "generation-id" },
  },
];

describe("legacy ingestion score-only organization cutoff", () => {
  beforeEach(() => {
    legacyIngestionGate.writeMode = "dual";
    legacyIngestionGate.scoreOnlyCutoff = undefined;
    enforceAuth.mockReset();
    recordIncrement.mockClear();
    vi.mocked(processEventBatch).mockReset();
    vi.mocked(processEventBatch).mockImplementation(async (batch) => ({
      successes: (batch as { id?: string }[]).map((event) => ({
        id: typeof event.id === "string" ? event.id : "unknown",
        status: 201,
      })),
      errors: [],
    }));
  });

  function authorizeOrg(organizationCreatedAt?: string) {
    enforceAuth.mockResolvedValue({
      success: true,
      scope: {
        projectId: "project",
        orgId: "org",
        organizationCreatedAt,
        apiKeyId: "key",
        publicKey: "pk-lf-test",
        plan: "cloud:hobby",
        rateLimitOverrides: [],
      },
      ctx: projectContext(),
    });
  }

  async function postBatch() {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "POST",
      headers: { authorization: "Basic dGVzdDp0ZXN0" },
      body: { batch: mixedBatch },
    });
    await handler(req, res);
    return res;
  }

  it("keeps every event when the cutoff is unset", async () => {
    authorizeOrg("2026-10-02T00:00:00.000Z");

    const res = await postBatch();

    expect(res._getStatusCode()).toBe(207);
    expect(res._getJSONData().errors).toEqual([]);
    expect(vi.mocked(processEventBatch).mock.calls[0][0]).toEqual(mixedBatch);
    expect(recordIncrement).not.toHaveBeenCalledWith(
      "langfuse.public_api.legacy_ingestion_non_score_rejected",
      expect.anything(),
      expect.anything(),
    );
  });

  it("keeps every event for an organization created before the cutoff", async () => {
    legacyIngestionGate.scoreOnlyCutoff = CUTOFF;
    authorizeOrg("2026-09-30T23:59:59.999Z");

    const res = await postBatch();

    expect(res._getStatusCode()).toBe(207);
    expect(res._getJSONData().errors).toEqual([]);
    expect(vi.mocked(processEventBatch).mock.calls[0][0]).toEqual(mixedBatch);
    expect(recordIncrement).not.toHaveBeenCalledWith(
      "langfuse.public_api.legacy_ingestion_non_score_rejected",
      expect.anything(),
      expect.anything(),
    );
  });

  it.each([
    ["on the cutoff", CUTOFF],
    ["after the cutoff", "2026-10-02T00:00:00.000Z"],
  ])(
    "rejects non-score events with the organization cutoff error for an organization created %s",
    async (_label, organizationCreatedAt) => {
      legacyIngestionGate.scoreOnlyCutoff = CUTOFF;
      authorizeOrg(organizationCreatedAt);

      const res = await postBatch();

      const cutoffError = expect.stringContaining(
        "no longer accepts trace or observation writes for this organization",
      );
      expect(res._getStatusCode()).toBe(207);
      expect(res._getJSONData()).toMatchObject({
        successes: [{ id: "score-event", status: 201 }],
        errors: [
          {
            id: "trace-event",
            status: 400,
            message: "Event type not accepted",
            error: cutoffError,
          },
          {
            id: "log-event",
            status: 400,
            message: "Event type not accepted",
            error: cutoffError,
          },
          {
            id: "generation-event",
            status: 400,
            message: "Event type not accepted",
            error: cutoffError,
          },
        ],
      });
      const [rejection] = res._getJSONData().errors as { error: string }[];
      expect(rejection.error).toContain("POST /api/public/otel/v1/traces");
      expect(rejection.error).toContain("POST /api/public/scores");
      expect(rejection.error).not.toContain("events_only");
      expect(rejection.error).not.toContain("LANGFUSE_MIGRATION_V4_WRITE_MODE");
      expect(vi.mocked(processEventBatch).mock.calls[0][0]).toEqual([
        mixedBatch[1],
      ]);
      expect(recordIncrement).toHaveBeenCalledTimes(1);
      expect(recordIncrement).toHaveBeenCalledWith(
        "langfuse.public_api.legacy_ingestion_non_score_rejected",
        3,
        { route: "POST /api/public/ingestion" },
      );
    },
  );

  it("keeps ingestion unchanged when the scope has no organization createdAt", async () => {
    legacyIngestionGate.scoreOnlyCutoff = CUTOFF;
    authorizeOrg(undefined);

    const res = await postBatch();

    expect(res._getJSONData().errors).toEqual([]);
    expect(vi.mocked(processEventBatch).mock.calls[0][0]).toEqual(mixedBatch);
    expect(recordIncrement).not.toHaveBeenCalled();
  });
});

describe("Langfuse Cloud v3 ingestion cutoff", () => {
  beforeEach(() => {
    legacyIngestionGate.writeMode = "dual";
    legacyIngestionGate.cloudRegion = "EU";
    legacyIngestionGate.v4CutoffIngestion = "true";
    legacyIngestionGate.v4CutoffExemptProjectIds = [];
    enforceAuth.mockReset();
    vi.mocked(processEventBatch).mockReset();
    vi.mocked(processEventBatch).mockImplementation(async (batch) => ({
      successes: (batch as { id?: string }[]).map((event) => ({
        id: typeof event.id === "string" ? event.id : "unknown",
        status: 201,
      })),
      errors: [],
    }));
    enforceAuth.mockResolvedValue({
      success: true,
      scope: {
        projectId: "project",
        orgId: "org",
        apiKeyId: "key",
        publicKey: "pk-lf-test",
        plan: "cloud:hobby",
        rateLimitOverrides: [],
      },
      ctx: projectContext(),
    });
  });

  afterEach(() => {
    legacyIngestionGate.cloudRegion = undefined;
    legacyIngestionGate.v4CutoffIngestion = "false";
    legacyIngestionGate.v4CutoffExemptProjectIds = [];
  });

  async function post(batch: unknown[]) {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "POST",
      headers: { authorization: "Basic dGVzdDp0ZXN0" },
      body: { batch },
    });
    await handler(req, res);
    return res;
  }

  it("still accepts score-create and rejects trace events with 410", async () => {
    const res = await post([
      { id: "trace", type: "trace-create", body: { id: "t" } },
      {
        id: "score",
        type: "score-create",
        body: { id: "s", name: "q", value: 1 },
      },
    ]);

    expect(res._getStatusCode()).toBe(207);
    expect(vi.mocked(processEventBatch).mock.calls[0][0]).toEqual([
      expect.objectContaining({ id: "score" }),
    ]);
    expect(res._getJSONData().errors).toEqual([
      expect.objectContaining({ id: "trace", status: 410 }),
    ]);
  });

  it("returns 410 for a batch with no score events and does not store it", async () => {
    const res = await post([
      { id: "trace", type: "trace-create", body: { id: "t" } },
    ]);

    expect(res._getStatusCode()).toBe(410);
    expect(processEventBatch).not.toHaveBeenCalled();
  });

  it("returns 410 to an organization created after the score-only cutoff", async () => {
    legacyIngestionGate.scoreOnlyCutoff = "2026-01-01T00:00:00.000Z";
    enforceAuth.mockResolvedValue({
      success: true,
      scope: {
        projectId: "project",
        orgId: "org",
        organizationCreatedAt: "2026-06-01T00:00:00.000Z",
        apiKeyId: "key",
        publicKey: "pk-lf-test",
        plan: "cloud:hobby",
        rateLimitOverrides: [],
      },
      ctx: projectContext(),
    });

    try {
      const res = await post([
        { id: "trace", type: "trace-create", body: { id: "t" } },
      ]);
      expect(res._getStatusCode()).toBe(410);
    } finally {
      legacyIngestionGate.scoreOnlyCutoff = undefined;
    }
  });

  it("does nothing when the switch is off, the project is exempt, or the install is self-hosted", async () => {
    const batch = [{ id: "trace", type: "trace-create", body: { id: "t" } }];

    legacyIngestionGate.v4CutoffIngestion = "false";
    expect((await post(batch))._getStatusCode()).toBe(207);

    legacyIngestionGate.v4CutoffIngestion = "true";
    legacyIngestionGate.v4CutoffExemptProjectIds = ["project"];
    expect((await post(batch))._getStatusCode()).toBe(207);

    legacyIngestionGate.v4CutoffExemptProjectIds = [];
    legacyIngestionGate.cloudRegion = undefined;
    expect((await post(batch))._getStatusCode()).toBe(207);
    expect(processEventBatch).toHaveBeenCalledTimes(3);
  });
});

describe("ingestion per-event authorization", () => {
  beforeEach(() => {
    legacyIngestionGate.writeMode = "dual";
    legacyIngestionGate.scoreOnlyCutoff = undefined;
    enforceAuth.mockReset();
    vi.mocked(processEventBatch).mockReset();
    vi.mocked(processEventBatch).mockImplementation((input, auth, options) =>
      originalProcessEventBatch.current!(input, auth, options),
    );
  });

  it("rejects public-key trace events the policy context does not allow", async () => {
    enforceAuth.mockResolvedValue({
      success: true,
      scope: {
        projectId: "project",
        orgId: "org",
        apiKeyId: "key",
        publicKey: "pk-lf-test",
        plan: "cloud:hobby",
        rateLimitOverrides: [],
      },
      ctx: projectContext({ actions: [], presentation: "publicKey" }),
    });
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "POST",
      headers: { authorization: "Bearer pk-lf-test" },
      body: {
        batch: [
          { id: "invalid-event", type: "trace-create" },
          {
            id: "trace-event",
            timestamp: new Date().toISOString(),
            type: "trace-create",
            body: { id: "trace-id" },
          },
          {
            id: "log-event",
            timestamp: new Date().toISOString(),
            type: "sdk-log",
            body: { log: "test" },
          },
        ],
      },
    });

    await handler(req, res);

    expect(res._getStatusCode()).toBe(207);
    expect(res._getJSONData()).toMatchObject({
      successes: [],
      errors: [
        { id: "invalid-event", status: 401, error: "Access Scope Denied" },
        { id: "trace-event", status: 401, error: "Access Scope Denied" },
      ],
    });
    expect(vi.mocked(processEventBatch).mock.calls[0][0]).not.toContainEqual(
      expect.objectContaining({ id: "trace-event" }),
    );
  });
});

describe("ingestion error responses", () => {
  beforeEach(() => {
    legacyIngestionGate.writeMode = "dual";
    legacyIngestionGate.scoreOnlyCutoff = undefined;
    enforceAuth.mockReset();
    enforceAuth.mockResolvedValue({
      success: true,
      scope: {
        projectId: "project",
        orgId: "org",
        apiKeyId: "key",
        publicKey: "pk-lf-test",
        plan: "cloud:hobby",
        rateLimitOverrides: [],
      },
      ctx: projectContext(),
    });
    vi.mocked(processEventBatch).mockReset();
  });

  it("answers 503 with Retry-After when event processing is throttled", async () => {
    vi.mocked(processEventBatch).mockRejectedValue(
      new ServiceUnavailableError("S3 is throttling uploads", {
        retryAfterSeconds: 7,
      }),
    );
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "POST",
      headers: { authorization: "Basic dGVzdDp0ZXN0" },
      body: { batch: mixedBatch },
    });

    await handler(req, res);

    expect(res._getStatusCode()).toBe(503);
    expect(res.getHeader("Retry-After")).toBe("7");
    expect(res._getJSONData()).toEqual({
      error: "ServiceUnavailableError",
      message: "S3 is throttling uploads",
    });
  });
});

describe("public flag on legacy trace writes", () => {
  const trace = { id: "trace-id", name: "trace", public: true };

  beforeEach(() => {
    legacyIngestionGate.writeMode = "dual";
    legacyIngestionGate.scoreOnlyCutoff = undefined;
    enforceAuth.mockReset();
    vi.mocked(processEventBatch).mockReset();
    vi.mocked(processEventBatch).mockResolvedValue({
      successes: [{ id: "trace-event", status: 201 }],
      errors: [],
    });
  });

  /** ingestedTrace posts the body with a key of the role and returns the trace handed to processing. */
  async function ingestedTrace(
    route: typeof handler,
    role: "INGEST" | "APPLICATION" | "MEMBER",
    body: Record<string, unknown>,
  ) {
    enforceAuth.mockResolvedValue({
      success: true,
      scope: {
        projectId: "project",
        orgId: "org",
        apiKeyId: "key",
        publicKey: "pk-lf-test",
        plan: "cloud:hobby",
        rateLimitOverrides: [],
      },
      ctx: projectContext({
        actions: systemRoleAccessRights[role].policies.flatMap(
          (policy): Action[] => policy.actions,
        ),
      }),
    });
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "POST",
      headers: { authorization: "Basic dGVzdDp0ZXN0" },
      body,
    });

    await route(req, res);

    const [batch] = vi.mocked(processEventBatch).mock.calls[0];
    return (batch[0] as { body: typeof trace }).body;
  }

  const batchBody = {
    batch: [
      {
        id: "trace-event",
        timestamp: "2026-10-01T00:00:00.000Z",
        type: "trace-create",
        body: trace,
      },
    ],
  };

  it.each([
    ["/api/public/ingestion", "INGEST", handler, batchBody],
    ["/api/public/ingestion", "APPLICATION", handler, batchBody],
    ["/api/public/traces", "INGEST", tracesHandler, trace],
    ["/api/public/traces", "APPLICATION", tracesHandler, trace],
  ] as const)(
    "%s ignores the flag from a key with role %s",
    async (_path, role, route, body) => {
      const ingested = await ingestedTrace(route, role, body);

      expect(ingested.name).toBe("trace");
      expect(ingested.public).toBeUndefined();
    },
  );

  it.each([
    ["/api/public/ingestion", handler, batchBody],
    ["/api/public/traces", tracesHandler, trace],
  ])("%s keeps the flag from a MEMBER key", async (_path, route, body) => {
    const ingested = await ingestedTrace(route, "MEMBER", body);

    expect(ingested.public).toBe(true);
  });
});
