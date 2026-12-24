import type { NextApiRequest, NextApiResponse } from "next";
import { createMocks } from "node-mocks-http";

import { randomUUID } from "crypto";
import {
  CLIENT_CAPABILITIES_META_KEY,
  PROTOCOL_VERSION_META_KEY,
  ProtocolErrorCode,
} from "@modelcontextprotocol/server";
import { ActionId, BatchActionStatus } from "@langfuse/shared";
import { env } from "@/src/env.mjs";
import {
  createApiKey,
  createBasicAuthHeader,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  systemRoleAccessRights,
  UserId,
} from "@langfuse/shared/rbac";
import { createTopicFacet } from "@langfuse/shared/topics/server";
import { prisma, type SystemRole } from "@langfuse/shared/src/db";

import mcpHandler from "@/src/pages/api/public/mcp";
import { authenticator } from "@/src/features/apiKeys/server/auth/authenticator";
import { handleListProjects } from "@/src/features/mcp/server/projects/tools/listProjects";
import { getEnabledTools } from "@/src/features/mcp/server/tools";
import type { AuthorizedServerContext } from "@/src/features/mcp/types";
import { topicsSnapshot } from "@/src/__tests__/fixtures/topics";
import { mockKeyContext } from "@/src/__tests__/server/mcp-auth-fixtures";
import { createPromptInDb } from "./mcp-helpers";

type KeyPair = { publicKey: string; secretKey: string };
type McpToolResponse = {
  result?: {
    content: { type: string; text: string }[];
    isError?: boolean;
    tools?: { name: string }[];
  };
  error?: { code: number; message: string };
};

// The authenticator reads the admin key when imported.
const { adminApiKey } = vi.hoisted(() => {
  process.env.ADMIN_API_KEY = "test-admin-api-key-mcp-route-auth";
  return { adminApiKey: process.env.ADMIN_API_KEY };
});

const initializeBody = {
  jsonrpc: "2.0",
  method: "initialize",
  params: {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "route-auth", version: "1.0.0" },
  },
  id: 1,
};

const baseHeaders = {
  host: "localhost:3000",
  "content-type": "application/json",
  accept: "application/json, text/event-stream",
};

const modernProtocolVersion = "2026-07-28";

const projectNotFoundMessage =
  "Project not found or this API key has no access to it.";

const permissionDeniedMessage = (action: string) =>
  `Access denied. The "${action}" permission is required to access this resource.`;

/** callMcp invokes the MCP route with a POST initialize, returning the status code. */
async function callMcp(authorization: Record<string, string>): Promise<number> {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: "POST",
    body: initializeBody,
    headers: { ...baseHeaders, ...authorization },
  });
  await mcpHandler(req, res);
  return res._getStatusCode();
}

/** callMcpMethod invokes a JSON-RPC method on the real MCP route with a secret key, optional URL query and declared client capabilities. */
async function callMcpMethod(
  key: KeyPair,
  method: string,
  params: Record<string, unknown>,
  query: Record<string, string> = {},
  capabilities: Record<string, unknown> = {},
) {
  const { req, res } = createMocks<NextApiRequest, NextApiResponse>({
    method: "POST",
    query,
    body: {
      jsonrpc: "2.0",
      method,
      params: {
        ...params,
        _meta: {
          [PROTOCOL_VERSION_META_KEY]: modernProtocolVersion,
          [CLIENT_CAPABILITIES_META_KEY]: capabilities,
        },
      },
      id: 1,
    },
    headers: {
      ...baseHeaders,
      "mcp-protocol-version": modernProtocolVersion,
      "mcp-method": method,
      // Names the tool or task, as 2026-07-28 requires of tools/call and tasks/*.
      ...(typeof (params.name ?? params.taskId) === "string"
        ? { "mcp-name": String(params.name ?? params.taskId) }
        : {}),
      authorization: `Bearer ${key.secretKey}`,
    },
  });
  await mcpHandler(req, res);
  return {
    status: res._getStatusCode(),
    body: JSON.parse(res._getData()) as McpToolResponse,
  };
}

/** callMcpTool invokes tools/call on the real MCP route with a secret key. */
function callMcpTool(
  key: KeyPair,
  name: string,
  args: Record<string, unknown>,
) {
  return callMcpMethod(key, "tools/call", { name, arguments: args });
}

/** parseToolJson parses the JSON text returned by a successful MCP tool call. */
function parseToolJson<T>(body: McpToolResponse): T {
  expect(body.error).toBeUndefined();
  expect(body.result?.isError).not.toBe(true);
  const text = body.result?.content[0]?.text;
  expect(text).toBeDefined();
  return JSON.parse(text!) as T;
}

/** expectToolDenied asserts both the HTTP status and JSON-RPC error of a denied tool call. */
function expectToolDenied(
  response: { status: number; body: McpToolResponse },
  message: string,
) {
  expect(response.status).toBe(200);
  expect(response.body.error).toEqual({
    code: ProtocolErrorCode.InvalidRequest,
    message,
  });
}

/** createKey creates an api key with a role, bound to a project or to the organization. */
async function createKey(params: {
  orgId: string;
  projectId?: string;
  role: SystemRole;
  isInAppAgentKey?: boolean;
}): Promise<KeyPair> {
  const creator = await prisma.user.create({
    data: { email: `apikey-creator-${randomUUID()}@example.com` },
  });
  const key = await createApiKey(prisma, {
    tenant: OrganizationId(params.orgId),
    scope: params.projectId
      ? ProjectId(params.projectId)
      : OrganizationId(params.orgId),
    role: SystemRoleId(params.role),
    createdBy: UserId(creator.id),
    isInAppAgentKey: params.isInAppAgentKey,
  });
  return { publicKey: key.publicKey, secretKey: key.secretKey };
}

/** connect authenticates a key the way the MCP route does. */
async function connect(key: KeyPair): Promise<AuthorizedServerContext> {
  const auth = await authenticator.authenticate({
    headers: { authorization: `Bearer ${key.secretKey}` },
  });
  if (!auth.success) throw auth.error;
  // listProjects skips authz, so it runs without a project.
  return mockKeyContext(auth.context) as AuthorizedServerContext;
}

describe("MCP route auth", () => {
  let orgId = "";
  let projectId = "";
  let secondProjectId = "";
  let projectKey: KeyPair;
  let agentKey: KeyPair;
  let orgKey: KeyPair;
  let originalMigration: string | undefined;

  beforeAll(async () => {
    originalMigration = (env as any).API_AUTH_MIGRATION;

    const base = await createOrgProjectAndApiKey();
    orgId = base.orgId;
    projectId = base.projectId;
    projectKey = { publicKey: base.publicKey, secretKey: base.secretKey };

    const second = await prisma.project.create({
      data: { name: `zz-second-${randomUUID()}`, orgId },
    });
    secondProjectId = second.id;

    orgKey = await createKey({ orgId, role: "ADMIN" });
    agentKey = await createKey({
      orgId,
      projectId,
      role: "LEGACY_PROJECT_API_KEY",
      isInAppAgentKey: true,
    });
  });

  afterAll(() => {
    (env as any).API_AUTH_MIGRATION = originalMigration;
  });

  it.each(["legacy", "shadow", "enforce"])(
    "connects every secret key and rejects other credentials in %s",
    async (mode) => {
      (env as any).API_AUTH_MIGRATION = mode;

      const statuses = {
        "project/basic": await callMcp({
          authorization: createBasicAuthHeader(projectId, projectKey.secretKey),
        }),
        "project/bearer-secret": await callMcp({
          authorization: `Bearer ${projectKey.secretKey}`,
        }),
        "project/bearer-public": await callMcp({
          authorization: `Bearer ${projectKey.publicKey}`,
        }),
        "agent/basic": await callMcp({
          authorization: createBasicAuthHeader(
            agentKey.publicKey,
            agentKey.secretKey,
          ),
        }),
        "org/basic": await callMcp({
          authorization: createBasicAuthHeader(
            orgKey.publicKey,
            orgKey.secretKey,
          ),
        }),
        "org/bearer-secret": await callMcp({
          authorization: `Bearer ${orgKey.secretKey}`,
        }),
        admin: await callMcp({
          authorization: `Bearer ${adminApiKey}`,
          "x-langfuse-admin-api-key": adminApiKey,
          "x-langfuse-project-id": projectId,
        }),
      };

      expect(statuses).toEqual({
        "project/basic": 200,
        "project/bearer-secret": 200,
        "project/bearer-public": 403,
        "agent/basic": 200,
        "org/basic": 200,
        "org/bearer-secret": 200,
        admin: 401,
      });
    },
  );

  it("lists every project of the organization for an organization key", async () => {
    const result = await handleListProjects({}, await connect(orgKey));
    expect(result).toEqual({
      projects: expect.arrayContaining([
        expect.objectContaining({ id: projectId }),
        expect.objectContaining({ id: secondProjectId }),
      ]),
    });
  });

  it("offers listProjects only to keys bound to no project", async () => {
    const toolNames = async (key: KeyPair) =>
      (await getEnabledTools(await connect(key))).map(
        (tool) => tool.definition.name,
      );
    await expect(toolNames(orgKey)).resolves.toContain("listProjects");
    await expect(toolNames(projectKey)).resolves.not.toContain("listProjects");
  });

  it("lists only the toolsets the connection URL selects", async () => {
    const listed = await callMcpMethod(
      projectKey,
      "tools/list",
      {},
      {
        toolsets: "prompts,unknown",
      },
    );
    expect(listed.body.result?.tools?.map((tool) => tool.name).sort()).toEqual([
      "createChatPrompt",
      "createTextPrompt",
      "getPrompt",
      "getPromptUnresolved",
      "listPrompts",
      "updatePromptLabels",
    ]);
  });

  it("lists only the tools a viewer key can call", async () => {
    const viewerKey = await createKey({ orgId, projectId, role: "VIEWER" });
    const listed = await callMcpMethod(viewerKey, "tools/list", {});
    const names = listed.body.result?.tools?.map((tool) => tool.name);
    expect(names).toContain("listPrompts");
    expect(names).not.toContain("createTextPrompt");
  });

  it("leaves deleted projects out", async () => {
    const deleted = await prisma.project.create({
      data: { name: `deleted-${randomUUID()}`, orgId },
    });
    const context = await connect(await createKey({ orgId, role: "ADMIN" }));
    await prisma.project.update({
      where: { id: deleted.id },
      data: { deletedAt: new Date() },
    });
    const result = (await handleListProjects({}, context)) as {
      projects: { id: string }[];
    };
    expect(result.projects.map((p) => p.id)).not.toContain(deleted.id);
  });

  describe("tasks", () => {
    const tasksCapabilities = {
      extensions: { "io.modelcontextprotocol/tasks": {} },
    };
    /** callTaskMethod sends tasks/get or tasks/cancel as a client that declares the tasks extension. */
    const callTaskMethod = (
      key: KeyPair,
      method: "tasks/get" | "tasks/cancel",
      taskId: string,
    ) => callMcpMethod(key, method, { taskId }, {}, tasksCapabilities);
    /** A task's id: `<kind>_<base64url(JSON [projectId, ref])>`. */
    const taskIdFor = (kind: string, projectId: string, ref: string) =>
      `${kind}_${Buffer.from(JSON.stringify([projectId, ref])).toString("base64url")}`;
    /** createBatchEvaluation stores a finished batch evaluation in a project. */
    const createBatchEvaluation = async (projectId: string) =>
      (
        await prisma.batchAction.create({
          data: {
            projectId,
            userId: "user-1",
            actionType: ActionId.ObservationBatchEvaluation,
            tableName: "observations",
            status: BatchActionStatus.Completed,
            query: {},
            totalCount: 2,
            processedCount: 2,
            failedCount: 0,
          },
        })
      ).id;
    /** createTopicsSnapshot stores a finished Topics snapshot in a project. */
    const createTopicsSnapshot = async (projectId: string) => {
      const facet = await createTopicFacet({
        projectId,
        name: `Facet ${randomUUID()}`,
        description: "Private facet",
        prompt: "Summarize the trace.",
      });
      return (await topicsSnapshot({ projectId, facetId: facet.id })).mapId;
    };
    const batchEvaluations = {
      kind: "batcheval",
      action: "evaluationRule:read",
      createRef: createBatchEvaluation,
      cannotStop: "A batch evaluation cannot be stopped.",
    } as const;
    const topicsSnapshots = {
      kind: "topicsnapshot",
      action: "topics:read",
      createRef: createTopicsSnapshot,
      cannotStop: "A Topics snapshot cannot be stopped.",
    } as const;
    const taskKinds = [batchEvaluations, topicsSnapshots];
    const createTask = async (
      { kind, createRef }: (typeof taskKinds)[number],
      projectId: string,
    ) => taskIdFor(kind, projectId, await createRef(projectId));
    const unknownTask = {
      code: ProtocolErrorCode.InvalidParams,
      message: "Task not found",
    };

    it.each(taskKinds)(
      "reads and cancels a project key's $kind task in the key's project",
      async (taskKind) => {
        const taskId = await createTask(taskKind, projectId);

        const read = await callTaskMethod(projectKey, "tasks/get", taskId);
        expect(read.body).toMatchObject({
          result: { taskId, status: "completed" },
        });
        const cancelled = await callTaskMethod(
          projectKey,
          "tasks/cancel",
          taskId,
        );
        expect(cancelled.body.error?.message).toContain(taskKind.cannotStop);
      },
    );

    it.each(taskKinds)(
      "reads and cancels an organization key's $kind task in the project its task id names",
      async (taskKind) => {
        const taskId = await createTask(taskKind, secondProjectId);

        const read = await callTaskMethod(orgKey, "tasks/get", taskId);
        expect(read.body).toMatchObject({
          result: { taskId, status: "completed" },
        });
        const cancelled = await callTaskMethod(orgKey, "tasks/cancel", taskId);
        expect(cancelled.body.error?.message).toContain(taskKind.cannotStop);
      },
    );

    it.each(taskKinds)(
      "answers a $kind task outside the key's projects as unknown",
      async (taskKind) => {
        // A project key reads no other project's task, even in its organization.
        const secondProjectTaskId = await createTask(taskKind, secondProjectId);
        // An organization key reads no project of another organization.
        const otherOrg = await createOrgProjectAndApiKey();
        const otherOrgTaskId = await createTask(taskKind, otherOrg.projectId);

        for (const [key, taskId] of [
          [projectKey, secondProjectTaskId],
          [orgKey, otherOrgTaskId],
        ] as const) {
          for (const method of ["tasks/get", "tasks/cancel"] as const) {
            const response = await callTaskMethod(key, method, taskId);
            expect(response.body.error).toEqual(unknownTask);
          }
        }
      },
    );

    it.each([
      { ...batchEvaluations, readableKind: topicsSnapshots },
      { ...topicsSnapshots, readableKind: batchEvaluations },
    ])(
      "answers a $kind task as unknown to an organization key missing only $action",
      async ({ readableKind, ...deniedKind }) => {
        // No built-in role lacks only this action. Narrow a role for a fresh
        // key, which still resolves its persisted assignment through the route.
        const role = systemRoleAccessRights.VIEWER;
        const original = role.policies;
        try {
          role.policies = original.map((policy) =>
            policy.resourceKind === "project"
              ? {
                  ...policy,
                  actions: policy.actions.filter(
                    (action) => action !== deniedKind.action,
                  ),
                }
              : policy,
          );
          const key = await createKey({ orgId, role: "VIEWER" });

          // The key reads the project's tasks of the other kind.
          const readableTaskId = await createTask(readableKind, projectId);
          const read = await callTaskMethod(key, "tasks/get", readableTaskId);
          expect(read.body).toMatchObject({
            result: { taskId: readableTaskId, status: "completed" },
          });

          const deniedTaskId = await createTask(deniedKind, projectId);
          for (const method of ["tasks/get", "tasks/cancel"] as const) {
            const response = await callTaskMethod(key, method, deniedTaskId);
            expect(response.body.error).toEqual(unknownTask);
          }
        } finally {
          role.policies = original;
        }
      },
    );
  });

  describe("limited-role organization keys", () => {
    const limitedRoles = ["VIEWER", "APPLICATION", "SCORES_INGEST"] as const;
    type LimitedRole = (typeof limitedRoles)[number];

    let foreignProjectId = "";
    let firstPromptName = "";
    let secondPromptName = "";
    let foreignPromptName = "";
    let keysByRole: Record<LimitedRole, KeyPair>;

    beforeAll(async () => {
      const foreign = await createOrgProjectAndApiKey();
      foreignProjectId = foreign.projectId;

      firstPromptName = `org-role-first-${randomUUID()}`;
      secondPromptName = `org-role-second-${randomUUID()}`;
      foreignPromptName = `org-role-foreign-${randomUUID()}`;

      await Promise.all([
        createPromptInDb({
          name: firstPromptName,
          prompt: "first project prompt",
          projectId,
        }),
        createPromptInDb({
          name: secondPromptName,
          prompt: "second project prompt",
          projectId: secondProjectId,
        }),
        createPromptInDb({
          name: foreignPromptName,
          prompt: "foreign org prompt",
          projectId: foreignProjectId,
        }),
      ]);

      keysByRole = {
        VIEWER: await createKey({ orgId, role: "VIEWER" }),
        APPLICATION: await createKey({ orgId, role: "APPLICATION" }),
        SCORES_INGEST: await createKey({ orgId, role: "SCORES_INGEST" }),
      };
    });

    it.each(["VIEWER", "APPLICATION"] as const)(
      "%s organization key reads prompts in each authorized project without cross-project leakage",
      async (role) => {
        const key = keysByRole[role];

        const first = await callMcpTool(key, "listPrompts", { projectId });
        expect(first.status).toBe(200);
        const firstNames = parseToolJson<{ data: { name: string }[] }>(
          first.body,
        ).data.map((p) => p.name);
        expect(firstNames).toContain(firstPromptName);
        expect(firstNames).not.toContain(secondPromptName);
        expect(firstNames).not.toContain(foreignPromptName);

        const second = await callMcpTool(key, "listPrompts", {
          projectId: secondProjectId,
        });
        expect(second.status).toBe(200);
        const secondNames = parseToolJson<{ data: { name: string }[] }>(
          second.body,
        ).data.map((p) => p.name);
        expect(secondNames).toContain(secondPromptName);
        expect(secondNames).not.toContain(firstPromptName);
        expect(secondNames).not.toContain(foreignPromptName);
      },
    );

    it("enforces role-derived read scope boundaries across authorized projects", async () => {
      // VIEWER holds datasets:read across both projects; APPLICATION does not.
      for (const targetProjectId of [projectId, secondProjectId]) {
        const viewerDatasets = await callMcpTool(
          keysByRole.VIEWER,
          "listDatasets",
          { projectId: targetProjectId },
        );
        expect(viewerDatasets.status).toBe(200);
        expect(
          parseToolJson<{ data: unknown[] }>(viewerDatasets.body).data,
        ).toEqual(expect.any(Array));

        const appDatasets = await callMcpTool(
          keysByRole.APPLICATION,
          "listDatasets",
          { projectId: targetProjectId },
        );
        expectToolDenied(appDatasets, permissionDeniedMessage("datasets:read"));

        // SCORES_INGEST holds only scores:save, so prompts:read is denied in every project.
        const scoresPrompts = await callMcpTool(
          keysByRole.SCORES_INGEST,
          "listPrompts",
          { projectId: targetProjectId },
        );
        expectToolDenied(
          scoresPrompts,
          permissionDeniedMessage("prompts:read"),
        );
      }

      // SCORES_INGEST also lacks project:read, so listProjects returns no projects.
      const projects = await callMcpTool(
        keysByRole.SCORES_INGEST,
        "listProjects",
        {},
      );
      expect(projects.status).toBe(200);
      expect(parseToolJson<{ projects: unknown[] }>(projects.body)).toEqual({
        projects: [],
      });
    });

    it.each(limitedRoles)(
      "%s organization key is denied mutating tools across authorized projects",
      async (role) => {
        const key = keysByRole[role];
        const deniedInFirst = `denied-${role.toLowerCase()}-first-${randomUUID()}`;
        const deniedInSecond = `denied-${role.toLowerCase()}-second-${randomUUID()}`;

        const mutateFirst = await callMcpTool(key, "createTextPrompt", {
          projectId,
          name: deniedInFirst,
          prompt: "blocked",
        });
        expectToolDenied(mutateFirst, permissionDeniedMessage("prompts:CUD"));

        const mutateSecond = await callMcpTool(key, "createTextPrompt", {
          projectId: secondProjectId,
          name: deniedInSecond,
          prompt: "blocked",
        });
        expectToolDenied(mutateSecond, permissionDeniedMessage("prompts:CUD"));

        const created = await prisma.prompt.findMany({
          where: {
            projectId: { in: [projectId, secondProjectId] },
            name: { in: [deniedInFirst, deniedInSecond] },
          },
          select: { id: true },
        });
        expect(created).toEqual([]);
      },
    );

    it.each(limitedRoles)(
      "%s organization key is denied read and mutating tools on a project outside its organization",
      async (role) => {
        const key = keysByRole[role];
        const deniedForeignPrompt = `denied-${role.toLowerCase()}-foreign-${randomUUID()}`;

        const foreignRead = await callMcpTool(key, "listPrompts", {
          projectId: foreignProjectId,
        });
        expectToolDenied(foreignRead, projectNotFoundMessage);
        expect(JSON.stringify(foreignRead.body)).not.toContain(
          foreignPromptName,
        );

        const foreignWrite = await callMcpTool(key, "createTextPrompt", {
          projectId: foreignProjectId,
          name: deniedForeignPrompt,
          prompt: "blocked",
        });
        expectToolDenied(foreignWrite, projectNotFoundMessage);

        const created = await prisma.prompt.findFirst({
          where: { projectId: foreignProjectId, name: deniedForeignPrompt },
          select: { id: true },
        });
        expect(created).toBeNull();
      },
    );
  });
});
