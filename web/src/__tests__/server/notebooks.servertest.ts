import { prisma } from "@langfuse/shared/src/db";
import {
  createApiKey,
  createOrgProjectAndApiKey,
} from "@langfuse/shared/src/server";
import {
  OrganizationId,
  ProjectId,
  SystemRoleId,
  UserId,
} from "@langfuse/shared/rbac";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { afterEach, expect, it } from "vitest";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { authenticator } from "@/src/features/apiKey/authenticator";
import {
  canCallTool,
  getEnabledTool,
  MCP_TOOLS,
} from "@/src/features/mcp/server/tools";
import { type ServerContext } from "@/src/features/mcp/types";
import { handleGetNotebook } from "@/src/features/mcp/server/notebooks/tools/getNotebook";
import { handleSaveNotebookDraft } from "@/src/features/mcp/server/notebooks/tools/saveNotebookDraft";
import { MAX_NOTEBOOK_NESTING } from "@/src/features/notebooks/schema";
import { saveDraft } from "@/src/features/notebooks/server/services/notebookService";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const orgIds: string[] = [];
const userIds: string[] = [];

afterEach(async () => {
  await prisma.organization.deleteMany({
    where: { id: { in: orgIds.splice(0) } },
  });
  await prisma.user.deleteMany({ where: { id: { in: userIds.splice(0) } } });
});

async function prepare() {
  const { org, project, auth, publicKey } = await createOrgProjectAndApiKey();
  orgIds.push(org.id);
  const user = await prisma.user.create({
    data: { email: `notebook-${randomUUID()}@example.com` },
  });
  userIds.push(user.id);
  const session = createSession({
    user: { id: user.id },
    organizations: [
      {
        id: org.id,
        name: org.name,
        role: "OWNER",
        projects: [{ id: project.id, name: project.name, role: "ADMIN" }],
      },
    ],
  });
  const caller = appRouter.createCaller({
    ...createInnerTRPCContext({ session, headers: {} }),
    prisma,
  });
  return {
    caller: caller.notebooks,
    save: (input: Omit<Parameters<typeof saveDraft>[0], "actor" | "ownerId">) =>
      saveDraft({ ...input, ownerId: user.id, actor: { session } }),
    session,
    user,
    projectId: project.id,
    orgId: org.id,
    auth,
    publicKey,
  };
}

const document = {
  documentId: "main",
  title: "Report",
  jsonl: "",
  properties: {},
};
const draft = { layout: { kind: "default" as const }, documents: [document] };

it("validates required enums and numeric bounds across all notebook documents", async () => {
  const { projectId, save } = await prepare();
  type Draft = Parameters<typeof save>[0]["draft"];
  const layout = {
    kind: "inbox",
    documents: ["main"],
    propertySchema: {
      status: { type: "enum", values: ["open", "closed"], required: true },
      priority: { type: "number", min: 1, max: 5 },
    },
  } satisfies Draft["layout"];
  const saveDocuments = (documents: Draft["documents"]) =>
    save({
      projectId,
      title: "Inbox",
      draft: { layout, documents },
    });

  await expect(
    saveDocuments([
      { ...document, properties: { priority: 0, typo: true } },
      {
        ...document,
        documentId: "hidden",
        properties: { status: "pending", priority: 6 },
      },
    ]),
  ).rejects.toMatchObject({
    code: "BAD_REQUEST",
    message: expect.stringMatching(
      /main\.typo.*main\.status.*main\.priority.*hidden\.status.*hidden\.priority/,
    ),
  });
  await expect(
    saveDocuments([
      { ...document, properties: { status: "open", priority: 5 } },
      { ...document, documentId: "hidden", properties: { status: "closed" } },
    ]),
  ).resolves.toMatchObject({ revision: 1 });
});

it("keeps notebooks private from other users with the same project permissions", async () => {
  const { caller, projectId, save, session } = await prepare();
  const { notebookId, revision } = await save({
    projectId,
    title: "Private",
    draft,
  });
  const other = appRouter.createCaller({
    ...createInnerTRPCContext({
      session: { ...session, user: { ...session.user, id: randomUUID() } },
      headers: {},
    }),
    prisma,
  }).notebooks;
  const ref = { projectId, notebookId };

  await expect(caller.list({ projectId })).resolves.toEqual([
    expect.objectContaining({ id: notebookId }),
  ]);
  await expect(other.list({ projectId })).resolves.toEqual([]);
  await expect(other.history(ref)).resolves.toEqual([]);
  await expect(other.view(ref)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(other.draft(ref)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(other.publish({ ...ref, revision })).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
});

it("rejects unsupported live table filters when validating an existing draft", async () => {
  const { caller, projectId, save } = await prepare();
  const { notebookId } = await save({
    projectId,
    title: "Report",
    draft,
  });
  // Simulate a draft stored before live-table filters were validated.
  await prisma.notebookRevisionDocument.updateMany({
    where: { notebookId, revision: 1 },
    data: {
      jsonl: JSON.stringify({
        id: "table",
        schema: "table@1",
        props: {
          source: {
            kind: "query",
            query: {
              schema: "observations@1",
              lookbackHours: 24,
              limit: 10,
              filters: [
                {
                  type: "positionInTrace",
                  column: "positionInTrace",
                  operator: "=",
                  key: "nthFromStart",
                  value: 1,
                },
              ],
            },
          },
          columns: [{ field: "name", label: "Name" }],
        },
      }),
    },
  });
  await expect(
    caller.validate({ projectId, notebookId }),
  ).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
});

it("rejects immutable title edits and base revisions on new notebooks", async () => {
  const { caller, projectId, save } = await prepare();
  await expect(
    save({ projectId, title: "Report", baseRevision: 1, draft }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });

  const { notebookId, revision } = await save({
    projectId,
    title: "Report",
    draft,
  });
  await expect(
    save({
      projectId,
      notebookId,
      title: "Renamed",
      baseRevision: revision,
      draft,
    }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(caller.view({ projectId, notebookId })).resolves.toMatchObject({
    title: "Report",
    number: revision,
  });
});

it("advertises inbox display settings and requires notebook read access for the MCP reader", () => {
  const get = MCP_TOOLS.find(
    ({ definition }) => definition.name === "get_notebook",
  );
  const save = MCP_TOOLS.find(
    ({ definition }) => definition.name === "save_notebook_draft",
  );
  expect(get?.definition.action).toBe("notebooks:read");
  expect(save?.definition.inputSchema).toMatchObject({
    properties: {
      layout: { properties: { propertyDisplay: { type: "array" } } },
    },
  });
});

it("round trips complete MCP drafts without losing hidden documents or inbox display settings", async () => {
  const { caller, projectId, orgId, save, user } = await prepare();
  await createOrgMembership(prisma, {
    userId: user.id,
    orgId,
    role: "OWNER",
  });
  const key = await createApiKey(prisma, {
    tenant: OrganizationId(orgId),
    scope: ProjectId(projectId),
    role: SystemRoleId("LEGACY_PROJECT_API_KEY"),
    createdBy: UserId(user.id),
    isInAppAgentKey: true,
  });
  const context: ServerContext = {
    projectId,
    orgId,
    apiKeyId: key.id,
    publicKey: key.publicKey,
    accessLevel: "project",
    plan: "oss",
    rateLimitOverrides: [],
    accessAuditLogEnabled: false,
    inAppAgent: {
      permissions: "tool-allowlist",
      allowedToolNames: ["save_notebook_draft"],
    },
    auth: {
      principal: {
        kind: "apiKey",
        scope: "PROJECT",
        apiKeyId: key.id,
        userId: user.id,
        isInAppAgentKey: true,
        publicKey: key.publicKey,
        presentation: "privateKey",
        organizations: [],
        boundResource: { orgId, projectId },
      },
      policies: [],
    },
  };
  const display = [{ key: "status", label: "Status" }];
  const { notebookId } = await save({
    projectId,
    title: "Inbox",
    draft: {
      layout: { kind: "inbox", documents: ["main"], propertyDisplay: display },
      documents: [document, { ...document, documentId: "hidden" }],
    },
  });
  const snapshot = await handleGetNotebook({ notebookId }, context);
  expect(snapshot).toMatchObject({
    layout: { kind: "inbox", documentIds: ["main"], propertyDisplay: display },
    documents: [{ documentId: "hidden" }, { documentId: "main" }],
  });
  const { revision, layout, documents } = snapshot as {
    revision: number;
  } & Pick<
    Parameters<typeof handleSaveNotebookDraft>[0],
    "layout" | "documents"
  >;
  await handleSaveNotebookDraft(
    { notebookId, baseRevision: revision, layout, documents },
    context,
  );
  await expect(caller.draft({ projectId, notebookId })).resolves.toMatchObject({
    layout: { kind: "inbox", documents: ["main"], propertyDisplay: display },
    documents: [{ documentId: "hidden" }, { documentId: "main" }],
  });
});

it("classifies deeply nested document properties as invalid input", async () => {
  const { projectId, save } = await prepare();
  let properties: Record<string, unknown> = {};
  for (let depth = 0; depth < MAX_NOTEBOOK_NESTING * 100; depth += 1) {
    properties = { nested: properties };
  }
  const result = await save({
    projectId,
    title: "Report",
    draft: { ...draft, documents: [{ ...document, properties }] },
  }).catch((error: unknown) => error);
  expect(result).toBeInstanceOf(TRPCError);
  if (!(result instanceof TRPCError)) throw new Error("Expected a tRPC error");
  expect(getHTTPStatusCodeFromError(result)).toBe(400);
});

it("rejects stale approvals and conflicting edits and preserves pinned publications", async () => {
  const { caller, projectId, save } = await prepare();
  const { notebookId } = await save({
    projectId,
    title: "Report",
    draft,
  });
  const ref = { projectId, notebookId };
  const approval = await caller.validate(ref);
  const edit = { ...ref, draft, baseRevision: approval.revision };
  const results = await Promise.allSettled([save(edit), save(edit)]);
  expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
    1,
  );
  expect(results.find(({ status }) => status === "rejected")).toMatchObject({
    reason: { code: "CONFLICT" },
  });
  await expect(caller.publish({ ...ref, ...approval })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  const approved = await caller.validate(ref);
  const publication = await caller.publish({ ...ref, ...approved });
  expect((await caller.history(ref)).map(({ number }) => number)).toEqual([
    approved.revision,
  ]);
  const latest = await save({
    ...ref,
    baseRevision: approved.revision,
    draft: {
      ...draft,
      documents: [{ ...document, title: "New draft" }],
    },
  });
  expect((await caller.history(ref)).map(({ number }) => number)).toEqual([
    latest.revision,
    approved.revision,
  ]);
  await expect(caller.publish({ ...ref, ...approved })).resolves.toEqual(
    publication,
  );
  await expect(
    caller.view({ ...ref, revision: approved.revision }),
  ).resolves.toMatchObject({
    document: { title: "Report" },
  });
});

it("opens an empty Inbox without exposing hidden documents or allowing publication", async () => {
  const { caller, projectId, save } = await prepare();
  const { notebookId, revision } = await save({
    projectId,
    title: "Inbox",
    draft: { layout: { kind: "inbox", documents: [] }, documents: [document] },
  });
  const ref = { projectId, notebookId };
  await expect(caller.view(ref)).resolves.toMatchObject({ documents: [] });
  await expect(
    caller.view({ ...ref, documentId: "main" }),
  ).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(caller.validate(ref)).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
  await expect(caller.publish({ ...ref, revision })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
});

it("hides notebook tools from ordinary project credentials", async () => {
  const { projectId, orgId, auth, publicKey } = await prepare();
  const authenticated = await authenticator.authenticate({
    headers: { authorization: auth },
  });
  if (!authenticated.success) throw authenticated.error;
  const apiKey = await prisma.apiKey.findUniqueOrThrow({
    where: { publicKey },
  });
  const context = {
    projectId,
    orgId,
    apiKeyId: apiKey.id,
    accessLevel: "project" as const,
    publicKey: apiKey.publicKey,
    plan: "oss" as const,
    rateLimitOverrides: [],
    accessAuditLogEnabled: false,
    auth: authenticated.context,
  };
  for (const name of [
    "get_notebook",
    "save_notebook_draft",
    "validate_notebook",
    "publish_notebook",
  ]) {
    await expect(getEnabledTool(name, context)).resolves.toBeUndefined();
  }
});

it("requires an MCP tool grant to publish a notebook", () => {
  const tool = MCP_TOOLS.find(
    ({ definition }) => definition.name === "publish_notebook",
  );
  if (!tool) throw new Error("Publication tool is missing");
  const context: ServerContext = {
    accessLevel: "project",
    projectId: "project",
    orgId: "organization",
    apiKeyId: "agent-key",
    publicKey: "public-key",
    plan: "oss",
    rateLimitOverrides: [],
    accessAuditLogEnabled: false,
    inAppAgent: {
      permissions: "tool-allowlist",
      allowedToolNames: ["publish_notebook"],
    },
  };
  expect(canCallTool(tool, context)).toBe(true);
  expect(
    canCallTool(tool, { ...context, inAppAgent: { permissions: "read" } }),
  ).toBe(false);
});
