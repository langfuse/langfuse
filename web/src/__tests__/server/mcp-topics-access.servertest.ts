import { randomUUID } from "node:crypto";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { LLMAdapter } from "@langfuse/shared";
import { getTopicRuns, saveTopicRun } from "@langfuse/shared/topics/server";
import { prisma } from "@langfuse/shared/src/db";
import {
  createApiKey,
  createBasicAuthHeader,
  createEvent,
  createEventsCh,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { topicsProject, topicsSnapshot } from "@/src/__tests__/fixtures/topics";
import { MAX_FACET_PROMPT_LENGTH } from "@/src/features/topics/facet-page/topic-facet-draft";
import {
  createInAppAgentMcpContext,
  createUserWithOrgRole,
} from "./mcp-helpers";
import { createMcpServer } from "@/src/features/mcp/server/mcpServer";
import { topicsFeature } from "@/src/features/mcp/server/topics";
import { authenticator } from "@/src/features/apiKeys/server/auth/authenticator";
import type { ServerContext } from "@/src/features/mcp/types";

// Exercise the real refresh receipt and run storage without dispatching paid work.
vi.mock("@langfuse/shared/src/server/topics/queue", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  enqueueTopicRuleRefit: vi.fn(),
}));
const generateTopicText = vi.hoisted(() => vi.fn());
vi.mock("@langfuse/shared/src/server/topics/text", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  generateTopicText,
}));

const TOPICS_TOOLS = topicsFeature.tools.map(
  ({ definition }) => definition.name,
);

async function configure(projectId: string) {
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
}

async function contextFor(key: {
  projectId: string;
  orgId: string;
  publicKey: string;
  secretKey: string;
}): Promise<ServerContext> {
  const authenticated = await authenticator.authenticate({
    headers: {
      authorization: createBasicAuthHeader(key.publicKey, key.secretKey),
    },
  });
  if (!authenticated.success) throw authenticated.error;
  const apiKey = await prisma.apiKey.findUniqueOrThrow({
    where: { publicKey: key.publicKey },
    select: { id: true },
  });
  return {
    projectId: key.projectId,
    orgId: key.orgId,
    apiKeyId: apiKey.id,
    publicKey: key.publicKey,
    plan: "oss",
    rateLimitOverrides: [],
    accessAuditLogEnabled: false,
    auth: authenticated.context,
  };
}

/** Connects an MCP client to the real server for one key's context. */
async function connect(context: ServerContext) {
  const server = await createMcpServer(context);
  const client = new Client({ name: "topics-access-test", version: "1.0.0" });
  const [serverTransport, clientTransport] =
    InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  return client;
}

async function callText(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
) {
  const result = await client.callTool({ name, arguments: args });
  return {
    isError: result.isError === true,
    text: (result.content as { text: string }[])[0]?.text ?? "",
  };
}

describe("Topics MCP tools access", () => {
  let owner: Awaited<ReturnType<typeof topicsProject>>;
  let other: Awaited<ReturnType<typeof topicsProject>>;
  let snapshot: Awaited<ReturnType<typeof topicsSnapshot>>;
  let ownerClient: Client;
  let otherClient: Client;

  beforeAll(async () => {
    owner = await topicsProject();
    other = await topicsProject();
    await Promise.all([configure(owner.projectId), configure(other.projectId)]);
    snapshot = await topicsSnapshot(owner);
    ownerClient = await connect(await contextFor(owner));
    otherClient = await connect(await contextFor(other));
  });

  afterAll(async () => {
    await Promise.all([ownerClient.close(), otherClient.close()]);
  });

  it("lists the Topics tools for projects with and without Topics data", async () => {
    const names = async (client: Client) =>
      (await client.listTools()).tools.map(({ name }) => name);
    expect(await names(ownerClient)).toEqual(
      expect.arrayContaining(TOPICS_TOOLS),
    );

    const plain = await createOrgProjectAndApiKey();
    const plainClient = await connect(await contextFor(plain));
    try {
      expect(await names(plainClient)).toEqual(
        expect.arrayContaining(TOPICS_TOOLS),
      );
      const blocked = await callText(plainClient, "testTopicFacet", {
        traceId: "trace",
        startTime: new Date().toISOString(),
        facetId: owner.facetId,
      });
      expect(blocked.isError).toBe(true);
      expect(blocked.text).toContain("summary, embedding, clustering");
      expect(blocked.text).toContain(`/project/${plain.projectId}/topics`);
    } finally {
      await plainClient.close();
    }
  });

  it("does not expose a project's Topics data to another project's key", async () => {
    for (const name of TOPICS_TOOLS) {
      await expect(
        otherClient.callTool({
          name,
          arguments: { projectId: owner.projectId },
        }),
        name,
      ).rejects.toThrow(/project not found|no access/i);
    }

    const byTrace = [
      {
        type: "stringOptions",
        column: "traceId",
        operator: "any of",
        value: [owner.traceId],
      },
    ];
    const byTopic = [
      {
        type: "stringOptions",
        column: "topicStableId",
        operator: "any of",
        value: [owner.topicId],
      },
    ];
    const reads: [string, Record<string, unknown>, string][] = [
      ["listTopicMaps", {}, `live_${owner.ruleId}`],
      ["listTopicFacets", {}, owner.facetId],
      ["listTopics", {}, owner.topicId],
      ["listTopicSummaries", { filter: byTopic }, owner.traceId],
      ["listTopicAssignments", { filter: byTopic }, owner.traceId],
    ];

    // Every list tool needs an isolation check.
    expect(reads.map(([tool]) => tool).sort()).toEqual(
      TOPICS_TOOLS.filter((name) => name.startsWith("list")).sort(),
    );

    const { mapId } = snapshot;
    const snapshotReads: [string, Record<string, unknown>, string][] = [
      ["listTopicMaps", { kind: "snapshot" }, mapId],
      ["listTopics", { mapId }, snapshot.topicId],
      ["listTopicSummaries", { mapId }, snapshot.traceId],
      ["listTopicAssignments", { mapId }, snapshot.traceId],
      ["listTopicMaps", { name: "Private snapshot" }, mapId],
      ["listTopics", { mapName: "Private snapshot" }, snapshot.topicId],
      ["listTopicSummaries", { mapName: "Private snapshot" }, snapshot.traceId],
      [
        "listTopicAssignments",
        { mapName: "Private snapshot" },
        snapshot.traceId,
      ],
      ["listTopics", { mapId: mapId.toUpperCase() }, snapshot.topicId],
    ];

    // Positive control: the owner's key reads each id through the same tool.
    for (const [tool, args, id] of [...reads, ...snapshotReads]) {
      const result = await callText(ownerClient, tool, args);
      expect(result.isError, `${tool}: ${result.text}`).toBe(false);
      expect(result.text).toContain(id);
    }

    for (const [tool, args, id] of [
      ...reads,
      ...snapshotReads,
      ["listTopicSummaries", { filter: byTrace }, owner.traceId],
      ["listTopicAssignments", { filter: byTrace }, owner.traceId],
    ] as const) {
      const result = await callText(otherClient, tool, args);
      expect(result.isError, `${tool}: ${result.text}`).toBe(false);
      expect(result.text).not.toContain(id);
    }
  });

  it("tests one draft or latest saved facet without persisting the draft or accepting foreign IDs", async () => {
    const trace = {
      traceId: randomUUID(),
      startTime: new Date().toISOString(),
    };
    const prompt = "Summarize this refund request.".padEnd(
      MAX_FACET_PROMPT_LENGTH,
      ".",
    );
    const draft = await callText(ownerClient, "testTopicFacet", {
      ...trace,
      prompt,
    });
    expect(draft.isError, draft.text).toBe(false);
    expect(JSON.parse(draft.text)).toMatchObject({ status: "skipped" });
    const facets = await callText(ownerClient, "listTopicFacets", {
      active: false,
    });
    expect(facets.isError, facets.text).toBe(false);
    expect(facets.text).not.toContain(prompt);

    const created = await callText(ownerClient, "createTopicFacet", {
      name: "Refund",
      prompt,
      outputDefinition: {
        labels: { options: [{ value: "billing" }, { value: "other" }] },
      },
      outputConfig: {
        display: { hiddenLabels: ["other"], labelColors: { billing: "blue" } },
      },
      requestId: randomUUID(),
    });
    expect(created.isError, created.text).toBe(false);
    const { id: facetId, revision } = JSON.parse(created.text);
    const updated = await callText(ownerClient, "updateTopicFacet", {
      facetId,
      ifRevision: revision,
      outputDefinition: {},
    });
    expect(updated.isError, updated.text).toBe(false);
    const cleared = JSON.parse(updated.text);
    expect(cleared.outputDefinition).toBeNull();
    const replay = await callText(ownerClient, "updateTopicFacet", {
      facetId,
      ifRevision: cleared.revision,
      outputConfig: cleared.outputConfig,
    });
    expect(replay.isError, replay.text).toBe(false);
    const saved = await callText(ownerClient, "testTopicFacet", {
      ...trace,
      facetId,
    });
    expect(saved.isError, saved.text).toBe(false);
    expect(JSON.parse(saved.text)).toMatchObject({
      facetId,
      version: 2,
      status: "skipped",
      automaticProcessing: false,
    });
    const audit = await prisma.auditLog.findMany({
      where: {
        projectId: owner.projectId,
        apiKeyId: (await contextFor(owner)).apiKeyId,
        resourceType: "trace",
        resourceId: trace.traceId,
        action: "testTopicFacet",
      },
      select: { after: true },
    });
    expect(audit).toHaveLength(2);
    expect(JSON.stringify(audit)).toContain(facetId);
    expect(JSON.stringify(audit)).not.toContain(prompt);
    const mapId = `live_${owner.ruleId}`;
    const map = await callText(ownerClient, "getTopicMap", { mapId });
    expect(map.isError, map.text).toBe(false);
    const { revision: ifRevision } = JSON.parse(map.text);
    const cohort = {
      filter: [],
      window: {
        from: new Date(Date.now() - 60_000).toISOString(),
        to: new Date().toISOString(),
      },
      facets: [{ facetId, version: 2 }],
    };
    for (const [tool, input] of [
      ["testTopicFacet", { ...trace, facetId }],
      ["getTopicFacet", { facetId }],
      [
        "updateTopicFacet",
        { facetId, ifRevision: JSON.parse(updated.text).revision, prompt },
      ],
      ["getTopicMap", { mapId: snapshot.mapId }],
      ["previewTopicMap", cohort],
      [
        "createTopicSnapshot",
        {
          ...cohort,
          name: "Foreign",
          requestId: randomUUID(),
        },
      ],
      ["updateTopicMap", { mapId, ifRevision, enabled: false }],
      ["refreshTopicMap", { mapId, requestId: randomUUID() }],
      ["deleteTopicMap", { mapId, ifRevision, confirm: true }],
    ] as const) {
      const result = await callText(otherClient, tool, input);
      expect(result.isError, tool).toBe(true);
      expect(result.text, tool).toMatch(/not.found/i);
      expect(result.text).not.toContain(prompt);
    }

    // A foreign facet cannot join the caller's own live maps.
    const ownMap = { mapId: `live_${other.ruleId}` };
    const before = await callText(otherClient, "getTopicMap", ownMap);
    for (const [tool, input] of [
      [
        "createLiveTopicMap",
        {
          name: "Foreign",
          filter: [],
          facetIds: [facetId],
          sampling: 1,
          enabled: true,
          requestId: randomUUID(),
        },
      ],
      [
        "updateTopicMap",
        {
          ...ownMap,
          ifRevision: JSON.parse(before.text).revision,
          facetIds: [other.facetId, facetId],
        },
      ],
    ] as const) {
      const result = await callText(otherClient, tool, input);
      expect(result.isError, tool).toBe(true);
      expect(result.text, tool).toContain("Select facets from this project.");
    }
    expect(await callText(otherClient, "getTopicMap", ownMap)).toEqual(before);
  });

  it("sends only the caller's own trace content to the model in a facet test", async () => {
    const traceId = randomUUID();
    const start = Date.now() - 60_000;
    await createEventsCh([
      createEvent({
        project_id: owner.projectId,
        trace_id: traceId,
        input: "Please refund order 4711.",
        start_time: start * 1000,
        event_ts: start * 1000,
      }),
    ]);
    generateTopicText.mockResolvedValue({
      output: { draft: { status: "applicable", summary: "Refund", notes: "" } },
    });
    const test = (client: Client, facetId: string) =>
      callText(client, "testTopicFacet", {
        traceId,
        startTime: new Date(start).toISOString(),
        facetId,
      });
    try {
      // Positive control: the owner's trace content reaches the model.
      const own = await test(ownerClient, owner.facetId);
      expect(JSON.parse(own.text), own.text).toMatchObject({ status: "done" });
      expect(generateTopicText).toHaveBeenCalledTimes(1);
      expect(JSON.stringify(generateTopicText.mock.calls)).toContain(
        "refund order 4711",
      );

      const foreign = await test(otherClient, other.facetId);
      expect(JSON.parse(foreign.text), foreign.text).toMatchObject({
        status: "skipped",
      });
      expect(generateTopicText).toHaveBeenCalledTimes(1);
    } finally {
      generateTopicText.mockReset();
    }
  });

  it("shares maps across the project but replays Halo requests only for the same user across keys", async () => {
    const member = () =>
      createUserWithOrgRole({ orgId: owner.orgId, role: "MEMBER" });
    const { userId } = await member();
    const halo = async (createdByUserId: string) => {
      const { context } = await createInAppAgentMcpContext({
        ...owner,
        createdByUserId,
      });
      return connect({
        ...context,
        inAppAgent: {
          permissions: "tool-allowlist",
          allowedToolNames: ["createLiveTopicMap", "refreshTopicMap"],
        },
      });
    };
    const first = await halo(userId);
    const next = await halo(userId);
    const another = await halo((await member()).userId);
    try {
      const input = {
        name: "Support",
        filter: [],
        facetIds: [owner.facetId],
        enabled: true,
        sampling: 1,
        requestId: randomUUID(),
      };
      const created = await callText(first, "createLiveTopicMap", input);
      expect(created.isError, created.text).toBe(false);
      const { id: mapId } = JSON.parse(created.text);
      expect(await callText(next, "createLiveTopicMap", input)).toEqual(
        created,
      );
      expect(
        await prisma.evaluationRule.findFirst({
          where: {
            projectId: owner.projectId,
            id: mapId.slice("live_".length),
          },
          select: { createdByUserId: true },
        }),
      ).toEqual({ createdByUserId: userId });
      const refresh = { mapId, requestId: randomUUID() };
      const accepted = await callText(first, "refreshTopicMap", refresh);
      expect(accepted.isError, accepted.text).toBe(false);
      expect(await callText(next, "refreshTopicMap", refresh)).toEqual(
        accepted,
      );
      const { runId } = JSON.parse(accepted.text).runs[0];
      const [run] = await getTopicRuns(owner.projectId, [runId]);
      await saveTopicRun({
        ...run,
        status: "skipped",
        finishedAt: new Date().toISOString(),
      });
      const poll = { mapId, refreshRequestId: refresh.requestId };
      const result = await callText(next, "getTopicMap", poll);
      expect(result.isError, result.text).toBe(false);
      expect(JSON.parse(result.text).refresh.runs).toMatchObject([
        { runId, facetId: owner.facetId, status: "skipped" },
      ]);
      const maps = await callText(another, "listTopicMaps");
      expect(maps.isError, maps.text).toBe(false);
      expect(maps.text).toContain(snapshot.mapId);
      expect(maps.text).toContain(mapId);
      for (const client of [another, ownerClient]) {
        const denied = await callText(client, "getTopicMap", poll);
        expect(denied.isError).toBe(true);
        expect(denied.text).toMatch(/not found/i);
      }
    } finally {
      await Promise.all([first.close(), next.close(), another.close()]);
    }
  });

  it("does not let a Halo write approval override a viewer's role", async () => {
    const { userId } = await createUserWithOrgRole({
      orgId: owner.orgId,
      role: "VIEWER",
    });
    const { context } = await createInAppAgentMcpContext({
      ...owner,
      createdByUserId: userId,
    });
    const client = await connect({
      ...context,
      inAppAgent: {
        permissions: "tool-allowlist",
        allowedToolNames: ["testTopicFacet"],
      },
    });
    try {
      const result = await callText(client, "testTopicFacet", {
        traceId: owner.traceId,
        startTime: new Date().toISOString(),
        facetId: owner.facetId,
      });
      expect(result.isError).toBe(true);
      expect(result.text).toContain("topics:CUD");
    } finally {
      await client.close();
    }
  });

  it("denies a key without topics:read", async () => {
    const creator = await prisma.user.create({
      data: { email: `topics-mcp-ingest-${randomUUID()}@example.com` },
    });
    const ingestKey = await createApiKey(prisma, {
      tenant: OrganizationId(owner.orgId),
      scope: ProjectId(owner.projectId),
      role: SystemRoleId("INGEST"),
      createdBy: UserId(creator.id),
    });
    const client = await connect(await contextFor({ ...owner, ...ingestKey }));
    try {
      for (const tool of TOPICS_TOOLS)
        await expect(
          client.callTool({ name: tool, arguments: {} }),
        ).rejects.toThrow();
    } finally {
      await client.close();
    }
  });
});
