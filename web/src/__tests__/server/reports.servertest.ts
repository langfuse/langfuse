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
  getEnabledTools,
  MCP_TOOLS,
} from "@/src/features/mcp/server/tools";
import { type ServerContext } from "@/src/features/mcp/types";
import { handleGetReport } from "@/src/features/mcp/server/reports/tools/getReport";
import { handleGetReportDocument } from "@/src/features/mcp/server/reports/tools/getReportDocument";
import { handlePatchReportDraft } from "@/src/features/mcp/server/reports/tools/patchReportDraft";
import { MAX_REPORT_NESTING } from "@/src/features/reports/schema";
import { saveDraft } from "@/src/features/reports/server/services/reportService";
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
    data: { email: `report-${randomUUID()}@langfuse.com` },
  });
  userIds.push(user.id);
  const session = createSession({
    user: { id: user.id, email: user.email },
    organizations: [
      {
        id: org.id,
        name: org.name,
        role: "OWNER",
        projects: [{ id: project.id, name: project.name, role: "ADMIN" }],
      },
    ],
  });
  session.user.featureFlags.reports = true;
  const caller = appRouter.createCaller({
    ...createInnerTRPCContext({ session, headers: {} }),
    prisma,
  });
  return {
    caller: caller.reports,
    save: (input: Omit<Parameters<typeof saveDraft>[0], "actor" | "ownerId">) =>
      saveDraft({
        ...input,
        ownerId: user.id,
        actor: {
          session: { ...session, orgId: org.id, projectId: project.id },
        },
      }),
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

it("validates required enums and numeric bounds across all report documents", async () => {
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

it("denies an owner access to existing reports without the Reports opt-in", async () => {
  const { projectId, save, session } = await prepare();
  const { reportId } = await save({ projectId, title: "Private", draft });
  const disabled = appRouter.createCaller({
    ...createInnerTRPCContext({
      session: {
        ...session,
        user: {
          ...session.user,
          featureFlags: { ...session.user.featureFlags, reports: false },
        },
      },
      headers: {},
    }),
    prisma,
  }).reports;

  await expect(disabled.list({ projectId })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(disabled.view({ projectId, reportId })).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
});

it("keeps reports private from other users with the same project permissions", async () => {
  const { caller, projectId, save, session } = await prepare();
  const { reportId } = await save({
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
  }).reports;
  const ref = { projectId, reportId };

  await expect(caller.list({ projectId })).resolves.toEqual([
    expect.objectContaining({ id: reportId }),
  ]);
  await expect(other.list({ projectId })).resolves.toEqual([]);
  await expect(other.history(ref)).resolves.toEqual([]);
  await expect(other.view(ref)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(other.draft(ref)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(other.validate(ref)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
});

it.each([
  ["view", "reports:read"],
  ["liveTable", "traces:read"],
  ["chart", "metrics:read"],
] as const)("denies %s without %s", async (procedure, scope) => {
  const { projectId, save, session } = await prepare();
  const { reportId, revision } = await save({
    projectId,
    title: "Restricted report",
    draft,
  });
  const restricted = appRouter.createCaller({
    ...createInnerTRPCContext({
      session: {
        ...session,
        user: { ...session.user, v4BetaEnabled: true },
        policies: session.policies.map((policies) =>
          policies.map((policy) => ({
            ...policy,
            actions: policy.actions.filter((action) => action !== scope),
          })),
        ),
      },
      headers: {},
    }),
    prisma,
  }).reports;

  const error = await restricted[procedure]({
    projectId,
    reportId,
    expectedRevision: revision,
    blockId: "evidence",
  }).catch((error: unknown) => error);

  if (!(error instanceof TRPCError)) throw new Error("Expected a tRPC error");
  expect(error.code).toBe("FORBIDDEN");
  expect(getHTTPStatusCodeFromError(error)).toBe(403);
});

it("rejects unsupported live table filters when validating an existing draft", async () => {
  const { caller, projectId, save } = await prepare();
  const { reportId } = await save({
    projectId,
    title: "Report",
    draft,
  });
  // Simulate a draft stored before live-table filters were validated.
  await prisma.reportRevisionDocument.updateMany({
    where: { reportId, revision: 1 },
    data: {
      blocks: [
        {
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
        },
      ],
    },
  });
  await expect(caller.validate({ projectId, reportId })).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
});

it("rejects an existing draft chart with an unknown metrics dimension", async () => {
  const { caller, projectId, save } = await prepare();
  const { reportId, revision } = await save({
    projectId,
    title: "Report",
    draft,
  });
  await prisma.reportRevisionDocument.updateMany({
    where: { reportId, revision },
    data: {
      blocks: [
        {
          id: "chart",
          schema: "chart@1",
          props: {
            config: {
              title: "Invalid chart",
              description: "",
              display: { chartType: "VERTICAL_BAR" },
              queries: [
                {
                  id: "a",
                  label: "Observations",
                  view: "observations",
                  dimensions: [{ field: "unknownDimension" }],
                  filters: [],
                  metrics: [
                    { id: "count", measure: "count", aggregation: "count" },
                  ],
                },
              ],
            },
            timeRange: {
              fromTimestamp: "2026-12-01T00:00:00Z",
              toTimestamp: "2026-12-02T00:00:00Z",
            },
          },
        },
      ],
    },
  });
  const error = await caller
    .validate({ projectId, reportId })
    .catch((cause: unknown) => cause);
  if (!(error instanceof TRPCError)) throw new Error("Expected a tRPC error");
  expect(getHTTPStatusCodeFromError(error)).toBe(400);
  expect(error.message).toContain("Unknown breakdown field: unknownDimension");
});

it("rejects immutable title edits and base revisions on new reports", async () => {
  const { caller, projectId, save } = await prepare();
  await expect(
    save({ projectId, title: "Report", baseRevision: 1, draft }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });

  const { reportId, revision } = await save({
    projectId,
    title: "Report",
    draft,
  });
  await expect(
    save({
      projectId,
      reportId,
      title: "Renamed",
      baseRevision: revision,
      draft,
    }),
  ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  await expect(caller.view({ projectId, reportId })).resolves.toMatchObject({
    title: "Report",
    number: revision,
  });
});

it("advertises inbox display settings and requires report read access for the MCP reader", () => {
  const get = MCP_TOOLS.find(
    ({ definition }) => definition.name === "getReport",
  );
  const save = MCP_TOOLS.find(
    ({ definition }) => definition.name === "patchReportDraft",
  );
  expect(get?.definition.action).toBe("reports:read");
  expect(save?.definition.inputSchema).toMatchObject({
    properties: {
      layout: { properties: { propertyDisplay: { type: "array" } } },
    },
  });
});

it("applies MCP block edits in batches without losing hidden documents or inbox display settings", async () => {
  const { caller, projectId, orgId, user } = await prepare();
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
    plan: "oss",
    rateLimitOverrides: [],
    accessAuditLogEnabled: false,
    inAppAgent: {
      permissions: "tool-allowlist",
      allowedToolNames: ["patchReportDraft"],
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
  await expect(getEnabledTool("getReport", context)).resolves.toBeUndefined();
  await prisma.user.update({
    where: { id: user.id },
    data: { featureFlags: { push: "reports" } },
  });
  expect(
    (await getEnabledTools(context)).map(({ definition }) => definition.name),
  ).toContain("getReport");
  const display = [{ key: "status", label: "Status" }];
  const created = await handlePatchReportDraft(
    {
      title: "Inbox",
      layout: {
        kind: "inbox",
        documentIds: ["main"],
        propertyDisplay: display,
      },
      documents: [
        { op: "upsert", documentId: "main", title: "Report" },
        { op: "upsert", documentId: "hidden", title: "Hidden" },
      ],
    },
    context,
  );
  const { reportId } = created as { reportId: string };
  const snapshot = await handleGetReport({ reportId }, context);
  expect(snapshot).toMatchObject({
    title: "Inbox",
    layout: { kind: "inbox", documentIds: ["main"], propertyDisplay: display },
    documents: [{ documentId: "hidden" }, { documentId: "main" }],
  });
  expect(snapshot).toHaveProperty("documents", [
    { documentId: "hidden", title: "Hidden" },
    { documentId: "main", title: "Report" },
  ]);
  const { revision } = snapshot as { revision: number };
  const firstBlock = {
    id: "first",
    schema: "text@1",
    props: {},
    content: [
      { type: "paragraph", content: [{ type: "text", text: "First" }] },
    ],
  };
  const secondBlock = {
    id: "second",
    schema: "text@1",
    props: {},
    content: [
      { type: "paragraph", content: [{ type: "text", text: "Second" }] },
    ],
  };
  const first = await handlePatchReportDraft(
    {
      reportId,
      baseRevision: revision,
      documents: [
        {
          op: "upsert",
          documentId: "main",
          blocks: [{ op: "upsert", block: firstBlock }],
        },
      ],
    },
    context,
  );
  expect(first).toMatchObject({ revision: revision + 1 });
  const secondPatch = {
    reportId,
    baseRevision: revision + 1,
    documents: [
      {
        op: "upsert" as const,
        documentId: "main",
        blocks: [{ op: "upsert" as const, block: secondBlock }],
      },
    ],
  };
  await handlePatchReportDraft(secondPatch, context);
  const documentRef = {
    reportId,
    documentId: "main",
    revision: revision + 2,
  };
  await expect(
    handleGetReportDocument({ ...documentRef, limit: 1 }, context),
  ).resolves.toMatchObject({
    revision: revision + 2,
    items: [{ line: 1, block: firstBlock }],
    endLine: 2,
    nextStartLine: 2,
  });
  await expect(
    handleGetReportDocument(
      { ...documentRef, startLine: 2, endLine: 2 },
      context,
    ),
  ).resolves.toMatchObject({
    items: [{ line: 2, block: secondBlock }],
    nextStartLine: null,
  });
  await expect(
    handleGetReportDocument(
      { ...documentRef, afterBlockId: firstBlock.id },
      context,
    ),
  ).resolves.toMatchObject({ items: [{ line: 2, block: secondBlock }] });
  await expect(
    handleGetReportDocument(
      { ...documentRef, beforeBlockId: secondBlock.id },
      context,
    ),
  ).resolves.toMatchObject({ items: [{ line: 1, block: firstBlock }] });
  await expect(
    handleGetReportDocument(
      { ...documentRef, revision: revision + 1, blockId: firstBlock.id },
      context,
    ),
  ).resolves.toMatchObject({
    revision: revision + 1,
    totalLines: 1,
    line: 1,
    block: firstBlock,
  });
  await expect(
    handleGetReportDocument(
      { ...documentRef, blockId: firstBlock.id, startLine: 1 },
      context,
    ),
  ).rejects.toThrow("Choose a block ID, a line range, or block boundaries.");
  await expect(handlePatchReportDraft(secondPatch, context)).rejects.toThrow(
    "The report has changed.",
  );
  const storedDraft = await caller.draft({ projectId, reportId });
  expect(storedDraft).toMatchObject({
    layout: { kind: "inbox", documents: ["main"], propertyDisplay: display },
    documents: [{ documentId: "hidden", jsonl: "" }, { documentId: "main" }],
  });
  const main = storedDraft.documents.find(
    ({ documentId }) => documentId === "main",
  );
  expect(main?.jsonl.split("\n").map((line) => JSON.parse(line))).toEqual([
    firstBlock,
    secondBlock,
  ]);
});

it("classifies deeply nested document properties as invalid input", async () => {
  const { projectId, save } = await prepare();
  let properties: NonNullable<
    Parameters<typeof saveDraft>[0]["draft"]["documents"][number]["properties"]
  > = {};
  for (let depth = 0; depth < MAX_REPORT_NESTING * 100; depth += 1) {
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
  const { reportId } = await save({
    projectId,
    title: "Report",
    draft,
  });
  const ref = { projectId, reportId };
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
  await expect(caller.publish({ ...ref, ...approved })).resolves.toEqual(
    publication,
  );
  expect((await caller.history(ref)).map(({ number }) => number)).toEqual([
    approved.revision,
    approval.revision,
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
    approval.revision,
  ]);
  await expect(
    caller.view({ ...ref, revision: approval.revision }),
  ).resolves.toMatchObject({
    number: approval.revision,
    document: { title: "Report" },
  });
  await expect(caller.publish({ ...ref, ...approved })).rejects.toMatchObject({
    code: "CONFLICT",
  });
  await expect(
    caller.view({ ...ref, revision: approved.revision }),
  ).resolves.toMatchObject({
    document: { title: "Report" },
  });
});

it("opens an empty Inbox without exposing hidden documents or allowing publication", async () => {
  const { caller, projectId, save } = await prepare();
  const { reportId, revision } = await save({
    projectId,
    title: "Inbox",
    draft: { layout: { kind: "inbox", documents: [] }, documents: [document] },
  });
  const ref = { projectId, reportId };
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

it("hides report tools from ordinary project credentials", async () => {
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
    publicKey: apiKey.publicKey,
    plan: "oss" as const,
    rateLimitOverrides: [],
    accessAuditLogEnabled: false,
    auth: authenticated.context,
  };
  const listedTools = (await getEnabledTools(context)).map(
    ({ definition }) => definition.name,
  );
  for (const name of [
    "getReport",
    "getReportDocument",
    "patchReportDraft",
    "validateReport",
  ]) {
    expect(listedTools).not.toContain(name);
    await expect(getEnabledTool(name, context)).resolves.toBeUndefined();
  }
});

it("requires an MCP tool grant to edit a report", () => {
  const tool = MCP_TOOLS.find(
    ({ definition }) => definition.name === "patchReportDraft",
  );
  if (!tool) throw new Error("Report editing tool is missing");
  const context: ServerContext = {
    projectId: "project",
    orgId: "organization",
    apiKeyId: "agent-key",
    publicKey: "public-key",
    plan: "oss",
    rateLimitOverrides: [],
    accessAuditLogEnabled: false,
    auth: {
      principal: { kind: "user", userId: "user", organizations: [] },
      policies: [],
    },
    inAppAgent: {
      permissions: "tool-allowlist",
      allowedToolNames: ["patchReportDraft"],
    },
  };
  expect(canCallTool(tool, context)).toBe(true);
  expect(
    canCallTool(tool, { ...context, inAppAgent: { permissions: "read" } }),
  ).toBe(false);
});
