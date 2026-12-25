import { randomUUID } from "crypto";
import { ForbiddenError, LangfuseNotFoundError } from "@langfuse/shared";
import { createOrgMembership } from "@langfuse/shared/memberships";
import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import { afterEach, expect, it } from "vitest";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { createInAppAgentMcpContext } from "@/src/__tests__/server/mcp-helpers";
import { authenticator } from "@/src/features/apiKeys/server/auth/authenticator";
import { handleGetReport } from "@/src/features/mcp/server/reports/tools/getReport";
import { handleGetReportDocument } from "@/src/features/mcp/server/reports/tools/getReportDocument";
import { handlePatchReportDraft } from "@/src/features/mcp/server/reports/tools/patchReportDraft";
import { handleValidateReport } from "@/src/features/mcp/server/reports/tools/validateReport";
import {
  canCallTool,
  getEnabledTool,
  getEnabledTools,
  MCP_TOOLS,
} from "@/src/features/mcp/server/tools";
import {
  type AuthorizedServerContext,
  type ServerContext,
} from "@/src/features/mcp/types";
import { readLatestDraft } from "@/src/features/reports/server/services/reportService";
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
    user,
    projectId: project.id,
    orgId: org.id,
    auth,
    publicKey,
  };
}

async function createHaloContext({
  orgId,
  projectId,
  userId,
}: {
  orgId: string;
  projectId: string;
  userId: string;
}): Promise<AuthorizedServerContext> {
  const { context } = await createInAppAgentMcpContext({
    projectId,
    orgId,
    createdByUserId: userId,
  });
  return {
    ...context,
    inAppAgent: {
      permissions: "tool-allowlist",
      allowedToolNames: ["patchReportDraft"],
    },
  };
}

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
  const context = await createHaloContext({
    orgId,
    projectId,
    userId: user.id,
  });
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
  expect(created).toMatchObject({ title: "Inbox" });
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
  expect(first).toMatchObject({
    revision: revision + 1,
    title: "Inbox",
  });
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
  ).rejects.toThrow(
    "Choose properties, a block ID, a line range, or block boundaries.",
  );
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

it("denies Reports MCP tools access to another project's report for the same user", async () => {
  const { projectId: projectAId, orgId, user } = await prepare();
  const projectB = await prisma.project.create({
    data: { name: "Project B", orgId },
  });
  await createOrgMembership(prisma, {
    userId: user.id,
    orgId,
    role: "OWNER",
  });
  await prisma.user.update({
    where: { id: user.id },
    data: { featureFlags: { push: "reports" } },
  });

  const [projectAContext, projectBContext] = await Promise.all([
    createHaloContext({ orgId, projectId: projectAId, userId: user.id }),
    createHaloContext({ orgId, projectId: projectB.id, userId: user.id }),
  ]);

  const initialBlock = {
    id: "intro",
    schema: "text@1" as const,
    props: {},
    content: [
      {
        type: "paragraph" as const,
        content: [{ type: "text" as const, text: "Project B secret" }],
      },
    ],
  };
  const createdInB = (await handlePatchReportDraft(
    {
      title: "Project B report",
      documents: [
        {
          op: "upsert",
          documentId: "main",
          title: "Main",
          blocks: [{ op: "upsert", block: initialBlock }],
        },
      ],
    },
    projectBContext,
  )) as { reportId: string; revision: number };

  // Positive controls: the same user can read and validate the report in project B.
  await expect(
    handleGetReport({ reportId: createdInB.reportId }, projectBContext),
  ).resolves.toMatchObject({
    reportId: createdInB.reportId,
    revision: createdInB.revision,
  });
  await expect(
    handleGetReportDocument(
      {
        reportId: createdInB.reportId,
        documentId: "main",
        revision: createdInB.revision,
      },
      projectBContext,
    ),
  ).resolves.toMatchObject({
    reportId: createdInB.reportId,
    items: [{ line: 1, block: initialBlock }],
  });
  await expect(
    handleValidateReport({ reportId: createdInB.reportId }, projectBContext),
  ).resolves.toEqual({ revision: createdInB.revision });

  // Cross-project denials: an in-app-agent context bound to project A cannot
  // read, mutate, or validate project B's report.
  await expect(
    handleGetReport({ reportId: createdInB.reportId }, projectAContext),
  ).rejects.toThrow(LangfuseNotFoundError);
  await expect(
    handleGetReportDocument(
      {
        reportId: createdInB.reportId,
        documentId: "main",
        revision: createdInB.revision,
      },
      projectAContext,
    ),
  ).rejects.toThrow(LangfuseNotFoundError);
  await expect(
    handlePatchReportDraft(
      {
        reportId: createdInB.reportId,
        baseRevision: createdInB.revision,
        documents: [
          {
            op: "upsert",
            documentId: "main",
            title: "Overwritten from project A",
          },
        ],
      },
      projectAContext,
    ),
  ).rejects.toThrow(LangfuseNotFoundError);
  await expect(
    handleValidateReport({ reportId: createdInB.reportId }, projectAContext),
  ).rejects.toThrow(LangfuseNotFoundError);

  // Rewriting context.projectId to project B without a B-bound key is rejected.
  await expect(
    handleGetReport(
      { reportId: createdInB.reportId },
      { ...projectAContext, projectId: projectB.id },
    ),
  ).rejects.toThrow(ForbiddenError);

  const unchanged = await readLatestDraft({
    projectId: projectB.id,
    reportId: createdInB.reportId,
    access: "owner",
    ownerId: user.id,
  });
  expect(unchanged.version).toBe(createdInB.revision);
  expect(unchanged.documents).toEqual([
    expect.objectContaining({
      documentId: "main",
      title: "Main",
      blocks: [initialBlock],
    }),
  ]);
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
      principal: {
        kind: "user",
        user: { id: "user", name: null, email: null },
        organizations: [],
      },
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

it("lets viewers read shared reports via MCP while keeping edits creator-only and disabling tools without reports:read", async () => {
  const { caller, projectId, orgId, user: creator } = await prepare();
  await createOrgMembership(prisma, {
    userId: creator.id,
    orgId,
    role: "OWNER",
  });
  await prisma.user.update({
    where: { id: creator.id },
    data: { featureFlags: { push: "reports" } },
  });
  const creatorContext = await createHaloContext({
    orgId,
    projectId,
    userId: creator.id,
  });

  const created = (await handlePatchReportDraft(
    {
      title: "Shared MCP report",
      documents: [{ op: "upsert", documentId: "main", title: "Main" }],
    },
    creatorContext,
  )) as { reportId: string; revision: number };

  const viewer = await prisma.user.create({
    data: {
      email: `report-viewer-${randomUUID()}@langfuse.com`,
      featureFlags: ["reports"],
    },
  });
  userIds.push(viewer.id);
  await createOrgMembership(prisma, {
    userId: viewer.id,
    orgId,
    role: "MEMBER",
  });
  const viewerContext = await createHaloContext({
    orgId,
    projectId,
    userId: viewer.id,
  });

  // Private report is invisible to non-owner via MCP.
  await expect(
    handleGetReport({ reportId: created.reportId }, viewerContext),
  ).rejects.toThrow(LangfuseNotFoundError);

  // After sharing, non-owner can read via getReport/getReportDocument/validateReport,
  // but patchReportDraft stays creator-only.
  await caller.share({ projectId, reportId: created.reportId });
  await expect(
    handleGetReport({ reportId: created.reportId }, viewerContext),
  ).resolves.toMatchObject({ title: "Shared MCP report" });
  await expect(
    handleGetReportDocument(
      { reportId: created.reportId, documentId: "main" },
      viewerContext,
    ),
  ).resolves.toMatchObject({ documentId: "main", title: "Main" });
  await expect(
    handleValidateReport({ reportId: created.reportId }, viewerContext),
  ).resolves.toEqual({ revision: created.revision });
  await expect(
    handlePatchReportDraft(
      {
        reportId: created.reportId,
        baseRevision: created.revision,
        documents: [{ op: "upsert", documentId: "main", title: "Hijacked" }],
      },
      viewerContext,
    ),
  ).rejects.toThrow(LangfuseNotFoundError);

  // User with NONE role (no reports:read) has all report MCP tools disabled.
  const noAccess = await prisma.user.create({
    data: {
      email: `report-none-${randomUUID()}@langfuse.com`,
      featureFlags: ["reports"],
    },
  });
  userIds.push(noAccess.id);
  await createOrgMembership(prisma, {
    userId: noAccess.id,
    orgId,
    role: "NONE",
  });
  const noAccessContext = await createHaloContext({
    orgId,
    projectId,
    userId: noAccess.id,
  });
  const enabledForNoAccess = (await getEnabledTools(noAccessContext)).map(
    ({ definition }) => definition.name,
  );
  expect(enabledForNoAccess).not.toContain("getReport");
  expect(enabledForNoAccess).not.toContain("patchReportDraft");
});
