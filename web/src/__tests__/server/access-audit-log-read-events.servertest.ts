import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { randomUUID } from "crypto";
import type { NextApiRequest, NextApiResponse } from "next";
import type { Session } from "next-auth";
import { createMocks } from "node-mocks-http";
import waitForExpect from "wait-for-expect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type * as SharedServer from "@langfuse/shared/src/server";
import type * as ServerAuth from "@/src/server/auth";

const staging = vi.hoisted(() => ({ fail: false }));
const auth = vi.hoisted(() => ({ session: null as Session | null }));

// The events tables exist only after the ClickHouse dev-tables setup, which the
// azure and redis-cluster CI runs skip.
const eventsTableAvailable = vi.hoisted(
  () => process.env.LANGFUSE_MIGRATION_V4_ALLOW_PREVIEW_OPT_IN === "true",
);

vi.mock("@langfuse/shared/src/server", async (importOriginal) => {
  const actual = await importOriginal<typeof SharedServer>();
  return {
    ...actual,
    stageAuditLogEvents: async (
      ...args: Parameters<typeof actual.stageAuditLogEvents>
    ) => {
      if (staging.fail) throw new Error("staging unavailable");
      return actual.stageAuditLogEvents(...args);
    },
  };
});

vi.mock("@/src/server/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof ServerAuth>()),
  getServerAuthSession: async () => auth.session,
}));

import {
  BatchExportFileFormat,
  BatchExportStatus,
  BatchTableNames,
  InternalServerError,
  Role,
} from "@langfuse/shared";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import {
  createApiKey,
  createBasicAuthHeader,
  createEvent,
  createEventsCh,
  createOrgProjectAndApiKey,
  createScoresCh,
  createTrace,
  createTraceScore,
  createTracesCh,
  getTraceByIdFromEventsTable,
  BatchExportQueue,
} from "@langfuse/shared/src/server";
import { handleGetScore } from "@/src/features/mcp/server/scores/tools/getScore";
import { OAUTH_GRANT_KEY_PREFIX } from "@/src/features/oauth/server/utils";
import { apiScopeActions } from "@/src/features/oauth/scopes";
import { ContextResolver } from "@/src/features/auth/policy/contextResolver";
import type { AuthorizedServerContext } from "@/src/features/mcp/types";
import { mockAuthContext } from "@/src/__tests__/server/mcp-auth-fixtures";
import getTraceHandler from "@/src/pages/api/public/traces/[traceId]";
import getScoresV3Handler from "@/src/pages/api/public/v3/scores";
import getObservationsV2Handler from "@/src/pages/api/public/v2/observations";
import downloadTraceHandler from "@/src/pages/api/traces/[traceId]/download";
import observationIOFieldHandler from "@/src/pages/api/traces/[traceId]/observations/[observationId]/io/[field]";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

async function setupOrg(accessAuditLogEnabled: boolean) {
  const fixture = await createOrgProjectAndApiKey({ plan: "Enterprise" });
  await prisma.organization.update({
    where: { id: fixture.orgId },
    data: { accessAuditLogEnabled },
  });
  return fixture;
}

async function accessEvents(orgId: string) {
  const rows = await prisma.auditLogStaging.findMany({
    where: {
      AND: [
        { payload: { path: ["orgId"], equals: orgId } },
        { payload: { path: ["kind"], equals: "access" } },
      ],
    },
  });
  return rows.map((row) => row.payload as Record<string, unknown>);
}

type SessionParams = {
  userId: string;
  orgId: string;
  projectId: string;
  accessAuditLogEnabled: boolean;
  supportAccess?: boolean;
  /** false signs in a user who belongs to no organization. */
  member?: boolean;
  projectRole?: Role;
};

function userSession(params: SessionParams): Session {
  return createSession({
    user: {
      id: params.userId,
      name: "Access Audit Reader",
      email: "reader@example.com",
    },
    organizations:
      params.member === false
        ? []
        : [
            {
              id: params.orgId,
              name: "Access Audit Org",
              role: params.supportAccess ? Role.VIEWER : Role.MEMBER,
              supportAccess: params.supportAccess,
              plan: "cloud:enterprise",
              accessAuditLogEnabled: params.accessAuditLogEnabled,
              projects: [
                {
                  id: params.projectId,
                  name: "Access Audit Project",
                  role: params.projectRole ?? Role.VIEWER,
                  retentionDays: null,
                  hasTraces: true,
                },
              ],
            },
          ],
  });
}

function trpcCaller(params: SessionParams) {
  const ctx = createInnerTRPCContext({
    session: userSession(params),
    headers: {},
  });
  return appRouter.createCaller({ ...ctx, prisma });
}

async function seedEventsTrace(projectId: string) {
  const traceId = randomUUID();
  const rootId = randomUUID();
  const childId = randomUUID();
  const startTime = Date.now() * 1000;
  await createEventsCh([
    createEvent({
      id: rootId,
      span_id: rootId,
      trace_id: traceId,
      project_id: projectId,
      parent_span_id: "",
      start_time: startTime,
    }),
    createEvent({
      id: childId,
      span_id: childId,
      trace_id: traceId,
      project_id: projectId,
      parent_span_id: rootId,
      start_time: startTime,
    }),
  ]);
  await waitForExpect(async () => {
    const trace = await getTraceByIdFromEventsTable({ projectId, traceId });
    expect(trace?.id).toBe(traceId);
  });
  return { traceId, observationIds: [rootId, childId], startTime };
}

async function getTraceViaPublicApi(auth: string, traceId: string) {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: "GET",
    headers: { authorization: auth },
    query: { traceId },
  });
  await getTraceHandler(req, res);
  return res;
}

afterEach(() => {
  staging.fail = false;
  auth.session = null;
});

describe("access events on GET /api/public/traces/{traceId}", () => {
  it("records the read with the API key as actor", async () => {
    const { orgId, projectId, auth } = await setupOrg(true);
    const trace = createTrace({ project_id: projectId });
    await createTracesCh([trace]);

    const res = await getTraceViaPublicApi(auth, trace.id);

    expect(res._getStatusCode()).toBe(200);
    const events = await accessEvents(orgId);
    expect(events).toEqual([
      expect.objectContaining({
        kind: "access",
        projectId,
        surface: "public-api",
        route: "GET /api/public/traces/{traceId}",
        resourceType: "trace",
        resourceId: trace.id,
        action: "read",
        outcome: "success",
        actor: { type: "API_KEY", apiKeyId: expect.any(String) },
        resourceRefs: [`trace:${trace.id}`, `session:${trace.session_id}`],
      }),
    ]);
  });

  it("fails the read when the event cannot be recorded", async () => {
    const { orgId, projectId, auth } = await setupOrg(true);
    const trace = createTrace({ project_id: projectId });
    await createTracesCh([trace]);
    staging.fail = true;

    const res = await getTraceViaPublicApi(auth, trace.id);

    expect(res._getStatusCode()).toBe(500);
    expect(await accessEvents(orgId)).toEqual([]);
  });
});

describe("access events on the MCP getScore tool", () => {
  async function mcpContext(fixture: {
    orgId: string;
    projectId: string;
    publicKey: string;
  }): Promise<AuthorizedServerContext> {
    const apiKey = await prisma.apiKey.findFirstOrThrow({
      where: { publicKey: fixture.publicKey },
      select: { id: true },
    });
    return {
      projectId: fixture.projectId,
      orgId: fixture.orgId,
      apiKeyId: apiKey.id,
      publicKey: fixture.publicKey,
      plan: "cloud:enterprise",
      rateLimitOverrides: [],
      accessAuditLogEnabled: true,
      auditRequest: { ip: "203.0.113.7", userAgent: "mcp-client" },
      auth: mockAuthContext({
        orgId: fixture.orgId,
        projectId: fixture.projectId,
        actions: ["scores:read"],
      }),
    };
  }

  it("records the read with the API key as actor and the score's trace", async () => {
    const fixture = await setupOrg(true);
    const score = createTraceScore({ project_id: fixture.projectId });
    await createScoresCh([score]);
    const context = await mcpContext(fixture);

    await handleGetScore({ scoreId: score.id }, context);

    expect(await accessEvents(fixture.orgId)).toEqual([
      expect.objectContaining({
        kind: "access",
        projectId: fixture.projectId,
        surface: "mcp",
        route: "getScore",
        resourceType: "score",
        resourceId: score.id,
        action: "read",
        outcome: "success",
        actor: { type: "API_KEY", apiKeyId: context.apiKeyId },
        resourceRefs: [`score:${score.id}`, `trace:${score.trace_id}`],
        params: JSON.stringify({ scoreId: score.id }),
        request: { ip: "203.0.113.7", userAgent: "mcp-client" },
      }),
    ]);
  });

  it("records a read by an in-app agent key with the user it acts for", async () => {
    const fixture = await setupOrg(true);
    const user = await prisma.user.create({
      data: { email: `${randomUUID()}@example.com`, name: "Agent User" },
    });
    const apiKey = await createApiKey(prisma, {
      tenant: OrganizationId(fixture.orgId),
      scope: ProjectId(fixture.projectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(user.id),
      isInAppAgentKey: true,
    });
    const score = createTraceScore({ project_id: fixture.projectId });
    await createScoresCh([score]);
    const context: AuthorizedServerContext = {
      ...(await mcpContext(fixture)),
      apiKeyId: apiKey.id,
      publicKey: apiKey.publicKey,
      inAppAgent: { permissions: "read" },
    };

    await handleGetScore({ scoreId: score.id }, context);

    expect(await accessEvents(fixture.orgId)).toEqual([
      expect.objectContaining({
        surface: "mcp",
        actor: {
          type: "API_KEY",
          apiKeyId: apiKey.id,
          userId: user.id,
          name: "Agent User",
          email: user.email,
        },
      }),
    ]);
  });

  it("records a read through an OAuth connection as the user who connected it", async () => {
    const fixture = await setupOrg(true);
    const user = await prisma.user.create({
      data: { email: `${randomUUID()}@example.com`, name: "OAuth User" },
    });
    const membership = await createOrgMembership(prisma, {
      orgId: fixture.orgId,
      userId: user.id,
      role: Role.MEMBER,
    });
    const client = await prisma.oAuthClient.create({
      data: {
        clientId: `https://client.example/${randomUUID()}/client.json`,
        registration: "CIMD",
        name: "Example client",
      },
    });
    const grant = await prisma.oAuthGrant.create({
      data: {
        id: randomUUID(),
        clientId: client.id,
        orgMembershipId: membership.id,
        scopes: ["scores:read"],
        resources: [],
        payload: {},
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    });
    const score = createTraceScore({ project_id: fixture.projectId });
    await createScoresCh([score]);
    const resolved = await new ContextResolver().resolve({
      authorization: "ephemeral",
      userId: user.id,
      actions: apiScopeActions(grant.scopes),
      resources: [ProjectId("*")],
      oauthGrant: {
        grantId: grant.id,
        clientId: client.clientId,
        orgId: fixture.orgId,
      },
    });
    if (!resolved.success) throw new Error("the OAuth caller did not resolve");
    const context: AuthorizedServerContext = {
      ...(await mcpContext(fixture)),
      apiKeyId: `${OAUTH_GRANT_KEY_PREFIX}${grant.id}`,
      userId: user.id,
      auth: resolved.context,
    };

    await handleGetScore({ scoreId: score.id }, context);

    expect(await accessEvents(fixture.orgId)).toEqual([
      expect.objectContaining({
        surface: "mcp",
        actor: expect.objectContaining({ type: "USER", userId: user.id }),
      }),
    ]);
  });

  it("fails the call when the event cannot be recorded", async () => {
    const fixture = await setupOrg(true);
    const score = createTraceScore({ project_id: fixture.projectId });
    await createScoresCh([score]);
    const context = await mcpContext(fixture);
    staging.fail = true;

    await expect(
      handleGetScore({ scoreId: score.id }, context),
    ).rejects.toBeInstanceOf(InternalServerError);
    expect(await accessEvents(fixture.orgId)).toEqual([]);
  });
});

describe("access events on GET /api/public/v3/scores", () => {
  async function listScoresViaPublicApi(auth: string) {
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "GET",
      headers: { authorization: auth },
      query: { fields: "core,subject" },
    });
    await getScoresV3Handler(req, res);
    return res;
  }

  it("records the list with every returned score and the trace it is attached to", async () => {
    const { orgId, projectId, auth } = await setupOrg(true);
    const score = createTraceScore({ project_id: projectId });
    await createScoresCh([score]);

    const res = await listScoresViaPublicApi(auth);

    expect(res._getStatusCode()).toBe(200);
    const events = await accessEvents(orgId);
    expect(events).toEqual([
      expect.objectContaining({
        kind: "access",
        projectId,
        surface: "public-api",
        route: "GET /api/public/v3/scores",
        resourceType: "score",
        action: "list",
        outcome: "success",
        resultCount: 1,
        actor: { type: "API_KEY", apiKeyId: expect.any(String) },
        resourceRefs: [`score:${score.id}`, `trace:${score.trace_id}`],
      }),
    ]);
    expect(events[0]).not.toHaveProperty("resourceId");
  });

  it("fails the list when the event cannot be recorded", async () => {
    const { orgId, projectId, auth } = await setupOrg(true);
    await createScoresCh([createTraceScore({ project_id: projectId })]);
    staging.fail = true;

    const res = await listScoresViaPublicApi(auth);

    expect(res._getStatusCode()).toBe(500);
    expect(res._getJSONData()).not.toHaveProperty("data");
    expect(await accessEvents(orgId)).toEqual([]);
  });
});

describe("access events on tRPC scores.byId", () => {
  it("records the read with the score and the trace it is attached to", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const score = createTraceScore({ project_id: projectId });
    await createScoresCh([score]);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });

    await caller.scores.byId({ projectId, scoreId: score.id });

    expect(await accessEvents(orgId)).toEqual([
      expect.objectContaining({
        surface: "trpc",
        route: "scores.byId",
        resourceType: "score",
        resourceId: score.id,
        action: "read",
        outcome: "success",
        resourceRefs: [`score:${score.id}`, `trace:${score.trace_id}`],
      }),
    ]);
  });

  it("stores the input as validated, without keys the procedure strips", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const score = createTraceScore({ project_id: projectId });
    await createScoresCh([score]);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });

    await caller.scores.byId({
      padding: "x".repeat(4096),
      projectId,
      scoreId: score.id,
    } as Parameters<typeof caller.scores.byId>[0]);

    const [event] = await accessEvents(orgId);
    expect(JSON.parse(event?.params as string)).toEqual({
      projectId,
      scoreId: score.id,
    });
  });

  it("records a read without an id no resource can have", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });

    await caller.scores.getScoreMetadataById({
      projectId,
      id: "s".repeat(801),
    });

    const events = await accessEvents(orgId);
    expect(events).toEqual([
      expect.objectContaining({
        route: "scores.getScoreMetadataById",
        outcome: "success",
        resourceRefs: [],
      }),
    ]);
    expect(events[0]).not.toHaveProperty("resourceId");
  });
});

describe("access events on tRPC events.scoresForTrace", () => {
  it("records a read with an empty trace id without failing it", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });

    await expect(
      caller.events.scoresForTrace({ projectId, traceId: "" }),
    ).resolves.toEqual([]);

    expect(await accessEvents(orgId)).toEqual([
      expect.objectContaining({
        route: "events.scoresForTrace",
        outcome: "success",
        resourceRefs: [],
      }),
    ]);
  });
});

describe("refused tRPC reads", () => {
  it("records the id the route names, without params or ids no resource can have", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const scoreId = randomUUID();
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
      member: false,
    });

    await expect(
      caller.scores.getScoreMetadataById({
        projectId,
        id: scoreId,
        traceId: "t".repeat(801),
      } as Parameters<typeof caller.scores.getScoreMetadataById>[0]),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    const events = await accessEvents(orgId);
    expect(events).toEqual([
      expect.objectContaining({
        route: "scores.getScoreMetadataById",
        resourceId: scoreId,
        outcome: "denied",
        resourceRefs: [`score:${scoreId}`],
      }),
    ]);
    expect(events[0]).not.toHaveProperty("params");
  });

  it("keeps the refusal when the event cannot be recorded", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
      member: false,
    });
    staging.fail = true;

    await expect(
      caller.scores.getScoreMetadataById({ projectId, id: randomUUID() }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });
  });
});

describe("access events on tRPC batchExport.create", () => {
  const exportInput = (projectId: string) => ({
    projectId,
    name: "trace export",
    query: { tableName: BatchTableNames.Traces, filter: null, orderBy: null },
    format: BatchExportFileFormat.CSV,
  });

  it("records the export with its params and destination", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
      projectRole: Role.MEMBER,
    });

    await caller.batchExport.create(exportInput(projectId));

    const exportRow = await prisma.batchExport.findFirstOrThrow({
      where: { projectId },
    });
    const events = await accessEvents(orgId);
    expect(events).toEqual([
      expect.objectContaining({
        surface: "trpc",
        route: "batchExport.create",
        resourceType: "batchExport",
        resourceId: exportRow.id,
        action: "export",
        resourceRefs: [],
      }),
    ]);
    expect(JSON.parse(events[0]?.params as string)).toEqual({
      ...exportInput(projectId),
      destination: "batch-export",
    });
  });

  it("fails the export without queueing it when the event cannot be recorded", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
      projectRole: Role.MEMBER,
    });
    const add = vi.spyOn(BatchExportQueue.getInstance()!, "add");
    staging.fail = true;

    try {
      await expect(
        caller.batchExport.create(exportInput(projectId)),
      ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
      expect(add).not.toHaveBeenCalled();
    } finally {
      add.mockRestore();
    }
    const exportRow = await prisma.batchExport.findFirstOrThrow({
      where: { projectId },
    });
    expect(exportRow.status).toBe(BatchExportStatus.FAILED);
  });
});

const maybe = eventsTableAvailable ? describe : describe.skip;

maybe("access events on GET /api/public/v2/observations", () => {
  it("records a read by an in-app agent key with the user it acts for", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const user = await prisma.user.create({
      data: { email: `${randomUUID()}@example.com`, name: "Agent User" },
    });
    const apiKey = await createApiKey(prisma, {
      tenant: OrganizationId(orgId),
      scope: ProjectId(projectId),
      role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
      createdBy: UserId(user.id),
      isInAppAgentKey: true,
    });
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "GET",
      headers: {
        authorization: createBasicAuthHeader(
          apiKey.publicKey,
          apiKey.secretKey,
        ),
      },
    });

    await getObservationsV2Handler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(await accessEvents(orgId)).toEqual([
      expect.objectContaining({
        route: "GET /api/public/v2/observations",
        actor: {
          type: "API_KEY",
          apiKeyId: apiKey.id,
          userId: user.id,
          name: "Agent User",
          email: user.email,
        },
      }),
    ]);
  });
});

maybe("access events on trace and observation downloads", () => {
  it("records a trace download with its row count", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const { traceId } = await seedEventsTrace(projectId);
    auth.session = userSession({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "GET",
      query: { traceId, projectId },
    });

    await downloadTraceHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    const events = await accessEvents(orgId);
    expect(events).toEqual([
      expect.objectContaining({
        surface: "internal-api",
        route: "GET /api/traces/{traceId}/download",
        resourceType: "trace",
        resourceId: traceId,
        action: "download",
        resourceRefs: [`trace:${traceId}`],
        resultCount: 2,
      }),
    ]);
    expect(JSON.parse(events[0]?.params as string)).toEqual({
      traceId,
      projectId,
      destination: "download",
    });
  });

  it("records an observation IO field download before streaming it", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const { traceId, observationIds, startTime } =
      await seedEventsTrace(projectId);
    const observationId = observationIds[0]!;
    auth.session = userSession({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });
    const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
      method: "GET",
      query: {
        traceId,
        observationId,
        field: "metadata",
        projectId,
        startTime: new Date(startTime / 1000).toISOString(),
      },
    });

    await observationIOFieldHandler(req, res);

    expect(res._getStatusCode()).toBe(200);
    expect(await accessEvents(orgId)).toEqual([
      expect.objectContaining({
        surface: "internal-api",
        route:
          "GET /api/traces/{traceId}/observations/{observationId}/io/{field}",
        resourceType: "observation",
        resourceId: observationId,
        action: "download",
        resourceRefs: [`observation:${observationId}`, `trace:${traceId}`],
        resultCount: 1,
      }),
    ]);
  });
});

maybe("access events on tRPC events.all", () => {
  it("records the list with every returned observation and its trace", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const { traceId, observationIds } = await seedEventsTrace(projectId);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });

    await caller.events.all({
      projectId,
      filter: [],
      searchQuery: null,
      searchType: [],
      page: 0,
      limit: 50,
      orderBy: null,
    });

    const events = await accessEvents(orgId);
    expect(events).toEqual([
      expect.objectContaining({
        route: "events.all",
        resourceType: "observation",
        action: "list",
        resultCount: 2,
      }),
    ]);
    expect(events[0]).not.toHaveProperty("resourceId");
    expect(events[0]?.resourceRefs).toEqual(
      expect.arrayContaining([
        `trace:${traceId}`,
        ...observationIds.map((id) => `observation:${id}`),
      ]),
    );
  });
});

maybe("access events on tRPC experiments.batchIO", () => {
  it("records the read with the run behind every returned output", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const experimentId = randomUUID();
    const itemId = randomUUID();
    const traceId = randomUUID();
    const rootId = randomUUID();
    await createEventsCh([
      createEvent({
        id: rootId,
        span_id: rootId,
        trace_id: traceId,
        project_id: projectId,
        parent_span_id: "",
        experiment_id: experimentId,
        experiment_name: "experiment",
        experiment_item_id: itemId,
        experiment_item_root_span_id: rootId,
        start_time: Date.now() * 1000,
      }),
    ]);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });

    await caller.experiments.batchIO({
      projectId,
      itemIds: [itemId],
      baseExperimentId: experimentId,
      compExperimentIds: [],
    });

    expect(await accessEvents(orgId)).toEqual([
      expect.objectContaining({
        route: "experiments.batchIO",
        resultCount: 1,
        resourceRefs: [`observation:${rootId}`, `trace:${traceId}`],
      }),
    ]);
  });
});

maybe("access events on tRPC events.byTraceId", () => {
  it("records the read with the user, the trace and its observations", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const { traceId, observationIds } = await seedEventsTrace(projectId);
    const userId = randomUUID();
    const caller = trpcCaller({
      userId,
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });

    await caller.events.byTraceId({ projectId, traceId });

    const events = await accessEvents(orgId);
    expect(events).toEqual([
      expect.objectContaining({
        kind: "access",
        projectId,
        surface: "trpc",
        route: "events.byTraceId",
        resourceId: traceId,
        resultCount: 2,
        actor: expect.objectContaining({
          type: "USER",
          userId,
          orgRole: "system/MEMBER",
          projectRole: "system/VIEWER",
        }),
      }),
    ]);
    expect(events[0]?.resourceRefs).toEqual(
      expect.arrayContaining([
        `trace:${traceId}`,
        ...observationIds.map((id) => `observation:${id}`),
      ]),
    );
    expect(events[0]?.actor).not.toHaveProperty("supportAccess");
  });

  it("records nothing for an org that has not opted in", async () => {
    const { orgId, projectId } = await setupOrg(false);
    const { traceId } = await seedEventsTrace(projectId);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: false,
    });

    await caller.events.byTraceId({ projectId, traceId });

    expect(await accessEvents(orgId)).toEqual([]);
  });

  it("records a support access read as such in an org that has not opted in", async () => {
    const { orgId, projectId } = await setupOrg(false);
    const { traceId } = await seedEventsTrace(projectId);
    const userId = randomUUID();
    const caller = trpcCaller({
      userId,
      orgId,
      projectId,
      accessAuditLogEnabled: false,
      supportAccess: true,
    });

    await caller.events.byTraceId({ projectId, traceId });

    expect(await accessEvents(orgId)).toEqual([
      expect.objectContaining({
        route: "events.byTraceId",
        resourceId: traceId,
        actor: expect.objectContaining({
          type: "USER",
          userId,
          orgRole: "system/VIEWER",
          supportAccess: true,
        }),
      }),
    ]);
  });

  it("fails the read when the event cannot be recorded", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const { traceId } = await seedEventsTrace(projectId);
    const caller = trpcCaller({
      userId: randomUUID(),
      orgId,
      projectId,
      accessAuditLogEnabled: true,
    });
    staging.fail = true;

    await expect(
      caller.events.byTraceId({ projectId, traceId }),
    ).rejects.toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });

  it("records a refused read by a non-member as denied", async () => {
    const { orgId, projectId } = await setupOrg(true);
    const { traceId } = await seedEventsTrace(projectId);
    const userId = randomUUID();
    const caller = trpcCaller({
      userId,
      orgId,
      projectId,
      accessAuditLogEnabled: true,
      member: false,
    });

    await expect(
      caller.events.byTraceId({ projectId, traceId }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    expect(await accessEvents(orgId)).toEqual([
      expect.objectContaining({
        route: "events.byTraceId",
        resourceType: "trace",
        resourceId: traceId,
        action: "read",
        outcome: "denied",
        outcomeReason: "UNAUTHORIZED",
        resourceRefs: [`trace:${traceId}`],
        actor: {
          type: "USER",
          userId,
          name: expect.any(String),
          email: expect.any(String),
        },
      }),
    ]);
  });
});
