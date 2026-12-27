import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";
import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LLMAdapter } from "@langfuse/shared";
import { EvaluatorBlockReason, prisma } from "@langfuse/shared/src/db";
import {
  topicEmbeddingConfigSchema,
  TOPICS_ANALYSIS_SMALL_SAMPLE_MIN_TRACES,
} from "@langfuse/shared/topics";
import {
  createTopicExecution,
  getTopicExecutionQueueState,
  getTopicRule,
  listTopicRules,
  readTopicExecution,
  readTopicRuleSetup,
  STALE_OPEN_RUN_MS,
  updateTopicFacetOutputConfig,
  writeTopicSummaries,
} from "@langfuse/shared/topics/server";
import {
  createApiKey,
  createBasicAuthHeader,
  createEvent,
  createEventsCh,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  systemRoleAccessRights,
} from "@langfuse/shared/rbac";
import topicsHandler from "@/src/pages/api/public/unstable/topics/index";
import topicHandler from "@/src/pages/api/public/unstable/topics/[topicStableId]";
import facetsHandler from "@/src/pages/api/public/unstable/topic-facets/index";
import facetHandler from "@/src/pages/api/public/unstable/topic-facets/[facetId]";
import { topicsProject, topicsSnapshot } from "@/src/__tests__/fixtures/topics";
import type { HttpMethod } from "@/src/features/public-api/server/withMiddlewares";
import {
  GetUnstableTopicFacetResponse,
  GetUnstableTopicFacetsResponse,
  GetUnstableTopicMapResponse,
  GetUnstableTopicMapsResponse,
} from "@/src/features/public-api/types/unstable-topics";
import summariesHandler from "@/src/pages/api/public/unstable/topic-summaries/index";
import assignmentsHandler from "@/src/pages/api/public/unstable/topic-assignments/index";
import mapsHandler from "@/src/pages/api/public/unstable/topic-maps/index";
import mapHandler from "@/src/pages/api/public/unstable/topic-maps/[mapId]/index";
import refreshHandler from "@/src/pages/api/public/unstable/topic-maps/[mapId]/refresh";
import previewHandler from "@/src/pages/api/public/unstable/topic-map-previews";

// Persist the actual snapshot and refresh runs, but never dispatch paid work.
vi.mock("@langfuse/shared/src/server/topics/queue", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  enqueueTopicRuleRefit: vi.fn(),
  enqueueTopicSnapshotSetup: vi.fn(),
  enqueueTopicExecution: vi.fn(),
  getTopicExecutionQueueState: vi.fn().mockResolvedValue("missing"),
}));

type Handler = (req: NextApiRequest, res: NextApiResponse) => Promise<void>;
type Project = Awaited<ReturnType<typeof topicsProject>>;

async function call(
  handler: Handler,
  authorization: string,
  method: HttpMethod,
  query: Record<string, string>,
  body?: Record<string, unknown>,
  headers: Record<string, string> = {},
) {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method,
    query,
    body,
    headers: { ...headers, authorization },
  });
  await handler(req, res);
  return { status: res._getStatusCode(), body: res._getJSONData() };
}

function get(
  handler: Handler,
  auth: string,
  query: Record<string, string> = {},
) {
  return call(handler, auth, "GET", query);
}

async function projectKey(
  project: Project,
  role: "INGEST" | "VIEWER" | "MEMBER",
) {
  const key = await createApiKey(prisma, {
    tenant: OrganizationId(project.orgId),
    scope: ProjectId(project.projectId),
    role: SystemRoleId(role),
    createdBy: "system",
  });
  return createBasicAuthHeader(key.publicKey, key.secretKey);
}

async function configuredProject() {
  const project = await topicsProject();
  const { projectId } = project;
  const key = await prisma.llmApiKeys.create({
    data: {
      projectId,
      provider: `openai-${randomUUID()}`,
      adapter: LLMAdapter.OpenAI,
      baseURL: "https://topics.invalid",
      secretKey: "encrypted",
      displaySecretKey: "...key",
    },
  });
  await prisma.topicConfig.create({
    data: {
      projectId,
      enabled: false,
      summaryLlmApiKeyId: key.id,
      summaryModel: "summary-model",
      embeddingLlmApiKeyId: key.id,
      embeddingModel: "embedding-model",
      embeddingDimensions: 1024,
      clusteringLlmApiKeyId: key.id,
      clusteringModel: "clustering-model",
    },
  });
  return project;
}

/**
 * Each Topics read by file: a query naming one of the project's resources,
 * that resource's id, and the status another project's key gets for it.
 */
function topicsRoutes(project: Project) {
  const { topicId, facetId, ruleId, traceId } = project;
  const mapId = `live_${ruleId}`;
  return {
    "topics/index": [topicsHandler, {}, topicId, 200],
    "topics/[topicStableId]": [
      topicHandler,
      { topicStableId: topicId },
      topicId,
      404,
    ],
    "topic-facets/index": [facetsHandler, {}, facetId, 200],
    "topic-facets/[facetId]": [facetHandler, { facetId }, facetId, 404],
    "topic-maps/index": [mapsHandler, {}, mapId, 200],
    "topic-maps/[mapId]/index": [mapHandler, { mapId }, mapId, 404],
    "topic-summaries/index": [summariesHandler, {}, traceId, 200],
    "topic-assignments/index": [assignmentsHandler, {}, traceId, 200],
  } satisfies Record<
    string,
    [Handler, Record<string, string>, string, 200 | 404]
  >;
}

const facetInput = () => ({
  name: "Refund reason",
  prompt: "Summarize the reason for requesting a refund.",
  requestId: randomUUID(),
});

const liveInput = (facetId: string) => ({
  kind: "live",
  requestId: randomUUID(),
  name: "Support",
  filter: [],
  sampling: 0.2,
  enabled: true,
  facetIds: [facetId],
});

const previewInput = () => ({
  window: {
    from: new Date(Date.now() - 86_400_000).toISOString(),
    to: new Date().toISOString(),
  },
  filter: [],
});

const snapshotInput = (facetId: string) => ({
  ...previewInput(),
  kind: "snapshot",
  name: "Support snapshot",
  requestId: randomUUID(),
  facets: [{ facetId, version: 1 }],
});

function managementRequests({ facetId, ruleId }: Project) {
  const mapId = `live_${ruleId}`;
  const ifRevision = randomUUID();
  return [
    [facetsHandler, "POST", {}, facetInput()],
    [
      facetHandler,
      "PATCH",
      { facetId },
      { ifRevision, prompt: "Summarize the issue." },
    ],
    [mapsHandler, "POST", {}, liveInput(facetId)],
    [mapsHandler, "POST", {}, snapshotInput(facetId)],
    [mapHandler, "PATCH", { mapId }, { ifRevision, enabled: false }],
    [mapHandler, "DELETE", { mapId }, { ifRevision, confirm: true }],
    [refreshHandler, "POST", { mapId }, { requestId: randomUUID() }],
    [previewHandler, "POST", {}, previewInput()],
  ] satisfies [
    Handler,
    HttpMethod,
    Record<string, string>,
    Record<string, unknown>,
  ][];
}

describe("unstable Topics public API access", () => {
  let owner: Project;
  let other: Project;
  let snapshot: Awaited<ReturnType<typeof topicsSnapshot>>;

  beforeAll(async () => {
    owner = await configuredProject();
    other = await configuredProject();
    snapshot = await topicsSnapshot(owner);
  });

  it("limits reads to the key's own project and rejects undeclared methods", async () => {
    const routes = topicsRoutes(owner);
    const files = readdirSync(
      path.resolve(process.cwd(), "src/pages/api/public/unstable"),
      { recursive: true, encoding: "utf8" },
    ).flatMap((file) =>
      file.startsWith("topic") && file.endsWith(".ts")
        ? [file.slice(0, -3)]
        : [],
    );
    // A new Topics route must join the table.
    const postOnly = {
      "topic-maps/[mapId]/refresh": refreshHandler,
      "topic-map-previews": previewHandler,
    };
    expect([...Object.keys(routes), ...Object.keys(postOnly)].sort()).toEqual(
      files.sort(),
    );
    const requests = managementRequests(owner);
    for (const [route, handler] of Object.entries(postOnly)) {
      for (const method of ["GET", "PUT", "PATCH", "DELETE"] as const) {
        expect(
          (await call(handler, owner.auth, method, {})).status,
          route,
        ).toBe(405);
      }
    }

    for (const [route, [handler, query, id, foreignStatus]] of Object.entries(
      routes,
    )) {
      // Positive control: the owner reads the id, so the checks below are not vacuous.
      const owned = await get(handler, owner.auth, query);
      expect(owned.status, route).toBe(200);
      expect(JSON.stringify(owned.body), route).toContain(id);
      if (handler === facetsHandler)
        GetUnstableTopicFacetsResponse.parse(owned.body);
      if (handler === facetHandler)
        GetUnstableTopicFacetResponse.parse(owned.body);
      if (handler === mapsHandler)
        GetUnstableTopicMapsResponse.parse(owned.body);
      if (handler === mapHandler) GetUnstableTopicMapResponse.parse(owned.body);

      const foreign = await get(handler, other.auth, query);
      expect(foreign.status, route).toBe(foreignStatus);
      expect(JSON.stringify(foreign.body), route).not.toContain(id);

      for (const method of ["POST", "PUT", "DELETE", "PATCH"] as const) {
        if (requests.some(([h, m]) => h === handler && m === method)) continue;
        expect(
          (await call(handler, owner.auth, method, query)).status,
          `${method} ${route}`,
        ).toBe(405);
      }
    }
  });

  it("keeps reads and deletion available without model setup but blocks other management actions", async () => {
    const project = await topicsProject();
    const { auth } = project;
    const facetId = project.facetId;
    const mapId = `live_${project.ruleId}`;
    expect((await get(facetsHandler, auth)).status).toBe(200);
    expect((await get(mapsHandler, auth)).status).toBe(200);
    expect(await get(facetHandler, auth, { facetId })).toMatchObject({
      status: 200,
      body: { id: facetId, automaticProcessing: false },
    });
    const map = await get(mapHandler, auth, { mapId });
    expect(map).toMatchObject({
      status: 200,
      body: { id: mapId, automaticProcessing: false },
    });
    const viewer = await projectKey(project, "VIEWER");
    expect(
      (await call(facetsHandler, viewer, "POST", {}, facetInput())).status,
    ).toBe(403);
    for (const [handler, method, query, body] of managementRequests(project)) {
      if (method === "DELETE") continue;
      expect(await call(handler, auth, method, query, body)).toMatchObject({
        status: 409,
        body: {
          code: "conflict",
          message: expect.stringContaining("summary, embedding, clustering"),
        },
      });
    }
    expect(
      await call(
        mapHandler,
        auth,
        "DELETE",
        { mapId },
        {
          ifRevision: map.body.revision,
          confirm: true,
        },
      ),
    ).toEqual({ status: 200, body: { id: mapId } });
  });

  it("serves a snapshot map and its results only from the key's own project", async () => {
    const ownerAuth = createBasicAuthHeader(owner.publicKey, owner.secretKey);
    const otherAuth = createBasicAuthHeader(other.publicKey, other.secretKey);
    const { mapId, topicId, traceId } = snapshot;
    const reads: [string, Handler, Record<string, string>, string, number][] = [
      ["topic-maps", mapsHandler, { kind: "snapshot" }, mapId, 200],
      ["topic-maps/[mapId]", mapHandler, { mapId }, mapId, 404],
      ["topics", topicsHandler, { mapId }, topicId, 200],
      ["topics/[id]", topicHandler, { topicStableId: topicId }, topicId, 404],
      ["topic-summaries", summariesHandler, { mapId }, traceId, 200],
      ["topic-assignments", assignmentsHandler, { mapId }, traceId, 200],
      ["topics kind", topicsHandler, { mapKind: "snapshot" }, topicId, 200],
      [
        "summaries kind",
        summariesHandler,
        { mapKind: "snapshot" },
        traceId,
        200,
      ],
      [
        "assignments kind",
        assignmentsHandler,
        { mapKind: "snapshot" },
        traceId,
        200,
      ],
      [
        "topic-maps name",
        mapsHandler,
        { name: "private snapshot" },
        mapId,
        200,
      ],
      [
        "topics name",
        topicsHandler,
        { mapName: "Private snapshot" },
        topicId,
        200,
      ],
      [
        "summaries name",
        summariesHandler,
        { mapName: "Private snapshot" },
        traceId,
        200,
      ],
      [
        "assignments name",
        assignmentsHandler,
        { mapName: "Private snapshot" },
        traceId,
        200,
      ],
      [
        "topics mapId case",
        topicsHandler,
        { mapId: mapId.toUpperCase() },
        topicId,
        200,
      ],
    ];
    for (const [route, handler, query, id, foreignStatus] of reads) {
      const owned = await get(handler, ownerAuth, query);
      expect(owned.status, route).toBe(200);
      expect(JSON.stringify(owned.body), route).toContain(id);

      const foreign = await get(handler, otherAuth, query);
      expect(foreign.status, route).toBe(foreignStatus);
      expect(JSON.stringify(foreign.body), route).not.toContain(id);
    }
  });

  it("does not expose another project's rows through filters naming its ids", async () => {
    const ownerAuth = createBasicAuthHeader(owner.publicKey, owner.secretKey);
    const otherAuth = createBasicAuthHeader(other.publicKey, other.secretKey);
    const filterOn = (column: string, value: string) => ({
      filter: JSON.stringify([
        { type: "stringOptions", column, operator: "any of", value: [value] },
      ]),
    });
    // Every filter that can name another project's ids or labels.
    const ownerMapId = `live_${owner.ruleId}`;
    const ownerFilters = [
      filterOn("traceId", owner.traceId),
      filterOn("topicStableId", owner.topicId),
      filterOn("facetId", owner.facetId),
      filterOn("mapId", ownerMapId),
      filterOn("topicName", "Private topic"),
    ];

    // Positive control: the owner sees its map and trace through every filter.
    for (const handler of [summariesHandler, assignmentsHandler])
      for (const query of ownerFilters) {
        const owned = await get(handler, ownerAuth, query);
        expect(owned.status).toBe(200);
        expect(
          owned.body.data.map((row: { traceId: string }) => row.traceId),
          query.filter,
        ).toEqual([owner.traceId]);
      }
    expect(
      JSON.stringify(
        (await get(topicsHandler, ownerAuth, filterOn("mapId", ownerMapId)))
          .body,
      ),
    ).toContain(owner.topicId);

    for (const handler of [summariesHandler, assignmentsHandler])
      for (const query of ownerFilters) {
        const result = await get(handler, otherAuth, query);
        expect(result.status).toBe(200);
        expect(JSON.stringify(result.body)).not.toContain(owner.traceId);
      }
    const topics = await get(
      topicsHandler,
      otherAuth,
      filterOn("mapId", ownerMapId),
    );
    expect(topics.status).toBe(200);
    expect(JSON.stringify(topics.body)).not.toContain(owner.topicId);
  });

  it("allows viewers to read and preview but not mutate, and denies ingestion keys", async () => {
    const ingest = await projectKey(owner, "INGEST");
    const viewer = await projectKey(owner, "VIEWER");
    for (const [handler, query] of Object.values(topicsRoutes(owner))) {
      expect((await get(handler, ingest, query)).status).toBe(403);
      expect((await get(handler, viewer, query)).status).toBe(200);
    }
    for (const [handler, method, query, body] of managementRequests(owner)) {
      expect((await call(handler, ingest, method, query, body)).status).toBe(
        403,
      );
      expect((await call(handler, viewer, method, query, body)).status).toBe(
        handler === previewHandler ? 200 : 403,
      );
    }
  });

  it("checks topics:read independently of topics:CUD and requires traces:read to preview", async () => {
    // No built-in role separates these actions. Narrow the role for fresh keys
    // while still resolving the actual persisted assignments through middleware.
    const role = systemRoleAccessRights.MEMBER;
    const original = role.policies;
    try {
      role.policies = [
        {
          resourceKind: "project",
          effect: "ALLOW",
          actions: ["project:read", "topics:CUD", "traces:read"],
        },
      ];
      const withoutTopics = await projectKey(owner, "MEMBER");
      for (const [handler, method, query, body] of managementRequests(owner)) {
        expect(
          (await call(handler, withoutTopics, method, query, body)).status,
        ).toBe(403);
      }
      role.policies = [
        {
          resourceKind: "project",
          effect: "ALLOW",
          actions: ["project:read", "topics:read"],
        },
      ];
      const withoutTraces = await projectKey(owner, "MEMBER");
      expect((await get(facetsHandler, withoutTraces)).status).toBe(200);
      expect(
        (await call(previewHandler, withoutTraces, "POST", {}, previewInput()))
          .status,
      ).toBe(403);
    } finally {
      role.policies = original;
    }
  });

  it("does not mutate foreign resources or accept foreign saved facets in a map or preview", async () => {
    const { facetId } = owner;
    const mapId = `live_${owner.ruleId}`;
    const map = await get(mapHandler, owner.auth, { mapId });
    const facet = await get(facetHandler, owner.auth, { facetId });
    const ownMap = { mapId: `live_${other.ruleId}` };
    const before = await get(mapHandler, other.auth, ownMap);
    const foreignMap = { mapId };
    const foreignFacet = { facetId };
    const { auth } = other;
    const snapshot = snapshotInput(facetId);
    const ifRevision = map.body.revision;
    expect(
      (
        await call(
          mapHandler,
          auth,
          "PATCH",
          { mapId, projectId: owner.projectId },
          { ifRevision, enabled: false },
        )
      ).status,
    ).toBe(403);
    // The project selector for multi-project keys cannot redirect a bound key.
    const selected = await call(
      mapHandler,
      auth,
      "PATCH",
      foreignMap,
      { ifRevision, enabled: false },
      { "langfuse-project-id": owner.projectId },
    );
    expect(selected.status).toBe(404);
    const attempts = [
      [
        facetHandler,
        "PATCH",
        foreignFacet,
        {
          ifRevision: facet.body.revision,
          prompt: "Describe this trace in detail.",
        },
        404,
      ],
      [mapHandler, "PATCH", foreignMap, { ifRevision, enabled: false }, 404],
      [refreshHandler, "POST", foreignMap, { requestId: randomUUID() }, 404],
      [mapHandler, "DELETE", foreignMap, { ifRevision, confirm: true }, 404],
      [mapsHandler, "POST", {}, liveInput(facetId), 400],
      [mapsHandler, "POST", {}, snapshot, 404],
      [
        mapHandler,
        "PATCH",
        ownMap,
        {
          ifRevision: before.body.revision,
          facetIds: [other.facetId, facetId],
        },
        400,
      ],
      [
        previewHandler,
        "POST",
        {},
        { ...previewInput(), facets: snapshot.facets },
        404,
      ],
    ] satisfies [
      Handler,
      HttpMethod,
      Record<string, string>,
      Record<string, unknown>,
      number,
    ][];
    for (const [handler, method, query, body, status] of attempts) {
      const result = await call(handler, auth, method, query, body);
      expect(result.status, `${method} ${JSON.stringify(query)}`).toBe(status);
    }
    expect(await get(mapHandler, other.auth, ownMap)).toEqual(before);
    expect(await get(facetHandler, owner.auth, { facetId })).toEqual(facet);
    expect(await get(mapHandler, owner.auth, { mapId })).toEqual(map);
  });

  it("requires an organization key to select a project in its own organization before creating a facet", async () => {
    const org = OrganizationId(owner.orgId);
    const key = await createApiKey(prisma, {
      tenant: org,
      scope: org,
      role: SystemRoleId("MEMBER"),
      createdBy: "system",
    });
    const auth = createBasicAuthHeader(key.publicKey, key.secretKey);
    const body = { ...facetInput(), name: randomUUID() };
    const create = (projectId?: string) =>
      call(
        facetsHandler,
        auth,
        "POST",
        {},
        body,
        projectId ? { "langfuse-project-id": projectId } : {},
      );
    expect((await create()).status).toBe(403);
    expect((await create(other.projectId)).status).toBe(404);
    const result = await create(owner.projectId);
    expect(result.status).toBe(201);
    const query = { facetId: result.body.id };
    expect((await get(facetHandler, owner.auth, query)).status).toBe(200);
    expect((await get(facetHandler, other.auth, query)).status).toBe(404);
  });

  it("saves unattached facets, versions only the definition and replays the original receipt", async () => {
    const project = await configuredProject();
    const auth = await projectKey(project, "MEMBER");
    const input = {
      ...facetInput(),
      outputDefinition: {
        labels: { options: [{ value: "billing" }, { value: "other" }] },
      },
    };
    const create = await call(facetsHandler, auth, "POST", {}, input);
    expect(create.status).toBe(201);
    expect(create.body).toMatchObject({
      name: input.name,
      prompt: input.prompt,
      outputDefinition: input.outputDefinition,
      version: 1,
      liveMapIds: [],
      automaticProcessing: false,
      revision: expect.any(String),
    });
    const query = { facetId: create.body.id };
    await updateTopicFacetOutputConfig({
      projectId: project.projectId,
      ...query,
      outputConfig: {
        clustering: { mode: "global" },
        display: { hiddenLabels: ["other"], labelColors: { billing: "blue" } },
      },
    });
    const current = await get(facetHandler, auth, query);
    const roundTrip = await call(facetHandler, auth, "PATCH", query, {
      ifRevision: current.body.revision,
      outputConfig: current.body.outputConfig,
    });
    expect(roundTrip).toEqual(current);
    const outputConfig = {
      clustering: { mode: "per_label" },
      display: { hiddenLabels: ["other"], labelColors: { billing: "blue" } },
    };
    const display = await call(facetHandler, auth, "PATCH", query, {
      ifRevision: current.body.revision,
      outputConfig: { clustering: outputConfig.clustering },
    });
    expect(display).toMatchObject({
      status: 200,
      body: { version: 1, outputConfig },
    });
    expect(display.body.revision).not.toBe(current.body.revision);
    const prompt = "What specific issue prompted the refund request?";
    const stale = await call(facetHandler, auth, "PATCH", query, {
      ifRevision: current.body.revision,
      prompt,
    });
    expect(stale.status).toBe(409);
    const edit = await call(facetHandler, auth, "PATCH", query, {
      ifRevision: display.body.revision,
      prompt,
      outputConfig: { display: { hiddenLabels: [] } },
    });
    expect(edit).toMatchObject({
      status: 200,
      body: {
        version: 2,
        prompt,
        outputConfig: {
          clustering: outputConfig.clustering,
          display: { hiddenLabels: [], labelColors: { billing: "blue" } },
        },
      },
    });
    expect(await call(facetsHandler, auth, "POST", {}, input)).toEqual(create);
    expect(
      (await call(facetsHandler, auth, "POST", {}, { ...input, prompt }))
        .status,
    ).toBe(409);
    expect(await get(facetHandler, auth, query)).toEqual(edit);
    const clear = await call(facetHandler, auth, "PATCH", query, {
      ifRevision: edit.body.revision,
      outputDefinition: {},
      outputConfig: { clustering: { mode: "global" } },
    });
    expect(clear).toMatchObject({
      status: 200,
      body: { version: 3, outputDefinition: null },
    });
    const separateKey = await call(
      facetsHandler,
      project.auth,
      "POST",
      {},
      {
        ...input,
        name: "Other refund reason",
      },
    );
    expect(separateKey.status).toBe(201);
    expect(separateKey.body.id).not.toBe(query.facetId);
    const separateProject = await call(
      facetsHandler,
      other.auth,
      "POST",
      {},
      input,
    );
    expect(separateProject.status).toBe(201);
    expect(separateProject.body.id).not.toBe(query.facetId);
  });

  it("creates a live map without backfill, replaces membership and guards edits and deletion by revision", async () => {
    const project = await configuredProject();
    const { auth, projectId, facetId } = project;
    const definition = facetInput();
    const facet = await call(facetsHandler, auth, "POST", {}, definition);
    expect(facet.status).toBe(201);
    // The same key may use one request id for distinct actions.
    const input = {
      ...liveInput(facet.body.id),
      requestId: definition.requestId,
    };
    const create = await call(mapsHandler, auth, "POST", {}, input);
    expect(create).toMatchObject({
      status: 201,
      body: {
        id: expect.stringMatching(/^live_/),
        kind: "live",
        enabled: true,
        automaticProcessing: false,
        facetIds: input.facetIds,
        revision: expect.any(String),
      },
    });
    expect(await call(mapsHandler, auth, "POST", {}, input)).toEqual(create);
    expect(
      (await call(mapsHandler, auth, "POST", {}, { ...input, enabled: false }))
        .status,
    ).toBe(409);
    const query = { mapId: create.body.id };
    const ruleId = query.mapId.slice("live_".length);
    expect(await listTopicRules(projectId)).toHaveLength(2);
    expect(await readTopicRuleSetup(projectId, ruleId)).toBeNull();
    const attached = await get(facetHandler, auth, { facetId: facet.body.id });
    expect(attached.body.liveMapIds).toEqual([query.mapId]);
    const edit = await call(mapHandler, auth, "PATCH", query, {
      ifRevision: create.body.revision,
      facetIds: [facetId],
      enabled: false,
    });
    expect(edit).toMatchObject({
      status: 200,
      body: {
        name: input.name,
        sampling: input.sampling,
        enabled: false,
        facetIds: [facetId],
      },
    });
    expect(edit.body.revision).not.toBe(create.body.revision);
    const stale = { ifRevision: create.body.revision };
    const update = await call(mapHandler, auth, "PATCH", query, {
      ...stale,
      enabled: true,
    });
    const remove = await call(mapHandler, auth, "DELETE", query, {
      ...stale,
      confirm: true,
    });
    expect(update.status).toBe(409);
    expect(remove.status).toBe(409);
    const current = { ifRevision: edit.body.revision };
    expect(
      (await call(mapHandler, auth, "DELETE", query, current)).status,
    ).toBe(400);
    expect(await getTopicRule(projectId, ruleId)).toMatchObject({
      facetIds: [facetId],
      enabled: false,
    });
    expect(
      await call(mapHandler, auth, "DELETE", query, {
        ...current,
        confirm: true,
      }),
    ).toEqual({
      status: 200,
      body: { id: query.mapId },
    });
    expect(await getTopicRule(projectId, ruleId)).toBeNull();
    expect((await get(mapHandler, auth, query)).status).toBe(404);
    expect(
      (await get(facetHandler, auth, { facetId: facet.body.id })).status,
    ).toBe(200);
    expect(
      await prisma.topicConfig.findUnique({ where: { projectId } }),
    ).toMatchObject({ enabled: false });
  });

  it("rejects omitted spending controls, draft facets and mixed live/snapshot fields", async () => {
    const live = liveInput(owner.facetId);
    const snapshot = snapshotInput(owner.facetId);
    for (const input of [
      { ...live, requestId: undefined },
      { ...live, sampling: undefined },
      { ...live, enabled: undefined },
      { ...live, window: snapshot.window },
      { ...snapshot, sampling: 0.1 },
      { ...snapshot, facets: [{ facetId: owner.facetId }] },
      { ...snapshot, facets: [{ prompt: "Describe the issue." }] },
    ]) {
      expect(
        (await call(mapsHandler, owner.auth, "POST", {}, input)).status,
      ).toBe(400);
    }
  });

  it("allows deleting a completed snapshot but not editing or refreshing it", async () => {
    const project = await configuredProject();
    const { mapId } = await topicsSnapshot(project);
    const { auth } = project;
    const query = { mapId };
    const current = await get(mapHandler, auth, query);
    expect(current).toMatchObject({ status: 200, body: { refresh: null } });
    const ifRevision = current.body.revision;
    const edit = await call(mapHandler, auth, "PATCH", query, {
      ifRevision,
      enabled: true,
    });
    const refresh = await call(refreshHandler, auth, "POST", query, {
      requestId: randomUUID(),
    });
    expect(edit.status).toBe(400);
    expect(refresh.status).toBe(400);
    const deletion = { ifRevision, confirm: true };
    expect(
      (await call(mapHandler, other.auth, "DELETE", query, deletion)).status,
    ).toBe(404);
    expect(await call(mapHandler, auth, "DELETE", query, deletion)).toEqual({
      status: 200,
      body: { id: mapId },
    });
    expect((await get(mapHandler, auth, query)).status).toBe(404);
  });

  it("previews distinct matching traces in-project and pins a paid snapshot to saved versions while paused", async () => {
    const { auth, projectId, facetId } = await configuredProject();
    const start = Date.now() - 7_200_000;
    const observation = (
      project: string,
      traceId: string,
      traceName = "support",
    ) => {
      const id = randomUUID();
      return createEvent({
        id,
        span_id: id,
        project_id: project,
        trace_id: traceId,
        trace_name: traceName,
        start_time: start * 1000,
        event_ts: (start + 1000) * 1000,
      });
    };
    const count = TOPICS_ANALYSIS_SMALL_SAMPLE_MIN_TRACES;
    const ids = Array.from({ length: count }, () => randomUUID());
    await createEventsCh([
      ...ids.map((id) => observation(projectId, id)),
      observation(projectId, ids[0]),
      observation(projectId, randomUUID(), "other"),
      observation(other.projectId, randomUUID()),
    ]);
    const input = {
      ...snapshotInput(facetId),
      filter: [
        {
          column: "traceName",
          type: "stringOptions",
          operator: "any of",
          value: ["support"],
        },
      ],
      summarize: { limit: count, selection: "latest" },
    };
    const { filter, window, facets } = input;
    const preview = await call(
      previewHandler,
      auth,
      "POST",
      {},
      { filter, window, facets, sampleLimit: 10 },
    );
    expect(preview).toMatchObject({
      status: 200,
      body: {
        matchedTraceCount: count,
        sampledTraceCount: count,
        coverage: [{ facetId, version: 1, summarizedCount: 0 }],
      },
    });
    expect(preview.body.traces).toHaveLength(10);
    for (const trace of preview.body.traces) {
      expect(ids).toContain(trace.traceId);
      expect(Date.parse(trace.startTime)).toBe(start);
    }
    const create = await call(mapsHandler, auth, "POST", {}, input);
    expect(create).toMatchObject({
      status: 201,
      body: {
        id: expect.stringMatching(/^snapshot_/),
        kind: "snapshot",
        automaticProcessing: false,
        facets: [{ facetId, facetVersion: 1 }],
      },
    });
    expect(await call(mapsHandler, auth, "POST", {}, input)).toEqual(create);
    const execution = await readTopicExecution(
      projectId,
      create.body.id.slice("snapshot_".length),
    );
    expect(execution?.input).toMatchObject({
      facets,
      analysis: { summarize: input.summarize },
    });
    const query = { facetId };
    const previous = await get(facetHandler, auth, query);
    const edit = await call(facetHandler, auth, "PATCH", query, {
      ifRevision: previous.body.revision,
      prompt: "Summarize the user's reason for contacting support.",
    });
    expect(edit).toMatchObject({
      status: 200,
      body: { version: 2, liveMapIds: previous.body.liveMapIds },
    });
    const pinned = await get(mapHandler, auth, { mapId: create.body.id });
    expect(pinned.body.facets).toMatchObject([{ facetId, facetVersion: 1 }]);
  });

  it("gates a snapshot only on the key's own project's summaries", async () => {
    const { auth, projectId, facetId } = await configuredProject();
    const start = new Date(Date.now() - 7_200_000);
    const ids = Array.from(
      { length: TOPICS_ANALYSIS_SMALL_SAMPLE_MIN_TRACES },
      () => randomUUID(),
    );
    // Trace IDs are caller-chosen, so another project can reuse them.
    await createEventsCh(
      [projectId, other.projectId].flatMap((project) =>
        ids.map((traceId) =>
          createEvent({
            project_id: project,
            trace_id: traceId,
            start_time: start.getTime() * 1000,
            event_ts: start.getTime() * 1000,
          }),
        ),
      ),
    );
    const summarize = (project: string) =>
      writeTopicSummaries(
        ids.map((traceId) => ({
          projectId: project,
          facetId,
          facetVersion: 1,
          traceId,
          sessionId: null,
          environment: "production",
          traceName: "support",
          unitStartTime: start.toISOString(),
          triggerType: "rule",
          ruleIds: [],
          executionId: null,
          state: "complete",
          summary: "Private summary",
          embedding: Array.from({ length: 1024 }, (_, i) => Number(i === 0)),
          transcriptId: "test",
          transcriptVersion: "test",
          transcriptBytes: 0,
          summaryModel: "summary-model",
          embeddingModel: "embedding-model",
          providedUsageDetails: {},
          usageDetails: {},
          providedCostDetails: {},
          costDetails: {},
          createdAt: start.toISOString(),
          metadata: {},
        })),
      );
    const create = (extra: Record<string, unknown> = {}) =>
      call(
        mapsHandler,
        auth,
        "POST",
        {},
        { ...snapshotInput(facetId), ...extra },
      );

    await summarize(other.projectId);
    const reuse = await create();
    expect(reuse.status).toBe(400);
    expect(reuse.body.message).toContain("at least");
    // Foreign summaries must not shrink the traces left to summarize either.
    const withSummaries = await create({
      summarize: { limit: ids.length, selection: "latest" },
    });
    expect(withSummaries.status).toBe(201);
    const execution = await readTopicExecution(
      projectId,
      withSummaries.body.id.slice("snapshot_".length),
    );
    expect(execution?.input).toMatchObject({
      analysis: { summarize: { limit: ids.length } },
    });

    // Positive control: the same summaries in the key's project pass the gate.
    await summarize(projectId);
    expect((await create()).status).toBe(201);
  });

  it("only allows deleting an interrupted snapshot once its job has stopped or gone stale", async () => {
    const { auth, projectId, facetId } = owner;
    const execution = await createTopicExecution(
      {
        projectId,
        requestId: randomUUID(),
        operation: "update",
        facets: [{ facetId, version: 1 }],
        timeRange: { from: new Date(Date.now() - 60_000), to: new Date() },
        exploratory: false,
        embeddingConfig: topicEmbeddingConfigSchema.parse({}),
        analysis: { label: "Interrupted snapshot", filter: [], seed: "seed" },
      },
      undefined,
      "user",
    );
    const query = { mapId: `snapshot_${execution.id}` };
    const remove = (ifRevision: string) =>
      call(mapHandler, auth, "DELETE", query, { ifRevision, confirm: true });
    const queue = vi.mocked(getTopicExecutionQueueState);
    queue.mockResolvedValueOnce("missing");
    expect((await remove(execution.updatedAt)).status).toBe(409);
    queue.mockResolvedValueOnce("failed");
    expect((await get(mapHandler, auth, query)).body.status).toBe("failed");

    const stale = await prisma.batchAction.update({
      where: { projectId, id: execution.id },
      data: { updatedAt: new Date(Date.now() - STALE_OPEN_RUN_MS - 1) },
    });
    const revision = stale.updatedAt.toISOString();
    for (const state of ["unknown", "active", "waiting"] as const) {
      queue.mockResolvedValueOnce(state);
      expect((await remove(revision)).status).toBe(409);
    }
    queue.mockResolvedValue("missing");
    expect((await get(mapHandler, auth, query)).body.status).toBe("failed");
    expect((await remove(execution.updatedAt)).status).toBe(409);
    expect((await remove(revision)).status).toBe(200);
  });

  it("replays an accepted refresh while busy without replacing the published run or resuming intake", async () => {
    const project = await configuredProject();
    const { auth, projectId, ruleId, facetId, runId } = project;
    const query = { mapId: `live_${ruleId}` };
    const input = { requestId: randomUUID() };
    const accepted = await call(
      refreshHandler,
      auth,
      "POST",
      { mapId: query.mapId.toUpperCase() },
      input,
    );
    expect(accepted).toMatchObject({
      status: 202,
      body: { ...query, runs: [{ facetId, runId: expect.any(String) }] },
    });
    expect(await call(refreshHandler, auth, "POST", query, input)).toEqual(
      accepted,
    );
    const newRunId = accepted.body.runs[0].runId;
    expect(newRunId).not.toBe(runId);
    const poll = { ...query, refreshRequestId: input.requestId };
    expect((await get(mapHandler, auth, poll)).body).toMatchObject({
      refresh: {
        runs: [
          { facetId, facetVersion: 1, runId: newRunId, status: "pending" },
        ],
      },
      facets: [{ facetId, clusteringRunId: runId }],
    });
    const otherKey = await projectKey(project, "VIEWER");
    expect((await get(mapHandler, otherKey, poll)).status).toBe(404);
    expect(
      await prisma.topicClusteringRun.findMany({
        where: { projectId, ruleId, status: "pending" },
      }),
    ).toMatchObject([{ id: newRunId, facetId }]);
    const current = await get(mapHandler, auth, query);
    expect(current.body).toMatchObject({
      automaticProcessing: false,
      refresh: { running: true },
      facets: [{ facetId, clusteringRunId: runId }],
    });
    const refresh = await call(refreshHandler, auth, "POST", query, {
      requestId: randomUUID(),
    });
    const deletion = await call(mapHandler, auth, "DELETE", query, {
      ifRevision: current.body.revision,
      confirm: true,
    });
    expect(refresh.status).toBe(409);
    expect(deletion.status).toBe(409);
    await prisma.topicClusteringRun.update({
      where: { projectId, id: newRunId },
      data: {
        status: "failed",
        error: "private provider diagnostics",
        finishedAt: new Date(),
      },
    });
    const failed = await get(mapHandler, auth, poll);
    expect(failed.body).toMatchObject({
      refresh: {
        running: false,
        runs: [{ runId: newRunId, status: "failed" }],
      },
      facets: [{ facetId, clusteringRunId: runId }],
    });
    expect(JSON.stringify(failed.body)).not.toContain(
      "private provider diagnostics",
    );
    const cooldown = await call(refreshHandler, auth, "POST", query, {
      requestId: randomUUID(),
    });
    expect(cooldown).toMatchObject({
      status: 429,
      body: { code: "rate_limited", details: { resetAt: expect.any(String) } },
    });
  });

  it("distinguishes a provider block from a user pause for explicit refresh", async () => {
    const { auth, projectId, ruleId } = await configuredProject();
    await prisma.topicConfig.update({
      where: { projectId },
      data: {
        blockedAt: new Date(),
        blockReason: EvaluatorBlockReason.LLM_CONNECTION_AUTH_INVALID,
      },
    });
    const query = { mapId: `live_${ruleId}` };
    expect((await get(mapHandler, auth, query)).status).toBe(200);
    const result = await call(refreshHandler, auth, "POST", query, {
      requestId: randomUUID(),
    });
    expect(result).toMatchObject({
      status: 409,
      body: {
        code: "conflict",
        message: expect.stringContaining("model connection"),
      },
    });
  });
});
