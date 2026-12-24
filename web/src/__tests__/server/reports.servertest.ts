import { InvalidRequestError, LangfuseConflictError } from "@langfuse/shared";
import { prisma } from "@langfuse/shared/src/db";
import {
  createOrgProjectAndApiKey,
  createTrace,
  createTracesCh,
} from "@langfuse/shared/src/server";
import { randomUUID } from "crypto";
import { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";
import { afterEach, expect, it } from "vitest";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { MAX_REPORT_NESTING } from "@/src/features/reports/schema";
import { EMPTY_RESOLVED_REPORT_ENTITY_LINKS } from "@/src/features/reports/server/services/reportEntityLinksService";
import {
  readLatestDraft,
  saveDraft,
} from "@/src/features/reports/server/services/reportService";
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
  const { org, project } = await createOrgProjectAndApiKey();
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
  };
}

const document = {
  documentId: "main",
  title: "Report",
  jsonl: "",
  properties: {},
};
const draft = { layout: { kind: "default" as const }, documents: [document] };

it("stores only changed documents and deletion markers", async () => {
  const { projectId, user, save } = await prepare();
  const second = { ...document, documentId: "second" };
  const { reportId } = await save({
    projectId,
    title: "Report",
    draft: { ...draft, documents: [document, second] },
  });
  await save({
    projectId,
    reportId,
    baseRevision: 1,
    draft: { ...draft, documents: [document, { ...second, title: "Edited" }] },
  });
  await save({ projectId, reportId, baseRevision: 2, draft });

  const rows = await prisma.reportVersionDocument.findMany({
    where: { reportId, version: { gt: 1 } },
    orderBy: { version: "asc" },
    select: { documentId: true, version: true, deleted: true },
  });
  expect(rows).toEqual([
    { documentId: "second", version: 2, deleted: false },
    { documentId: "second", version: 3, deleted: true },
  ]);
  const latest = await readLatestDraft({
    projectId,
    reportId,
    access: "owner",
    ownerId: user.id,
  });
  expect(
    latest.documents.map(({ documentId, version }) => ({
      documentId,
      version,
    })),
  ).toEqual([{ documentId: "main", version: 1 }]);
});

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
    httpCode: 400,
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
  await expect(disabled.delete({ projectId, reportId })).rejects.toMatchObject({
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
  await expect(other.delete(ref)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(caller.list({ projectId })).resolves.toEqual([
    expect.objectContaining({ id: reportId }),
  ]);
});

it("deletes a report, cascades its revisions and documents, and writes an audit log", async () => {
  const { caller, projectId, save } = await prepare();
  const { reportId } = await save({
    projectId,
    title: "Quarterly review",
    draft,
  });
  const ref = { projectId, reportId };

  await expect(caller.delete(ref)).resolves.toEqual({ reportId });
  await expect(caller.list({ projectId })).resolves.toEqual([]);
  await expect(caller.view(ref)).rejects.toMatchObject({ code: "NOT_FOUND" });
  await expect(caller.delete(ref)).rejects.toMatchObject({ code: "NOT_FOUND" });

  const [versions, documents, audit] = await Promise.all([
    prisma.reportVersion.findMany({ where: { reportId } }),
    prisma.reportVersionDocument.findMany({ where: { reportId } }),
    prisma.auditLog.findFirst({
      where: {
        projectId,
        resourceType: "report",
        resourceId: reportId,
        action: "delete",
      },
    }),
  ]);
  expect(versions).toEqual([]);
  expect(documents).toEqual([]);
  expect(audit).not.toBeNull();
});

it.each([
  ["view", "reports:read"],
  ["delete", "reports:CUD"],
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
  await prisma.reportVersionDocument.updateMany({
    where: { reportId, version: 1 },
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
  await prisma.reportVersionDocument.updateMany({
    where: { reportId, version: revision },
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

it("accepts unchanged titles but rejects renames and base revisions on new reports", async () => {
  const { caller, projectId, save } = await prepare();
  await expect(
    save({ projectId, title: "Report", baseRevision: 1, draft }),
  ).rejects.toThrow(InvalidRequestError);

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
  ).rejects.toThrow(InvalidRequestError);
  await expect(caller.view({ projectId, reportId })).resolves.toMatchObject({
    title: "Report",
    number: revision,
  });
  await expect(
    save({
      projectId,
      reportId,
      title: "Report",
      baseRevision: revision,
      draft,
    }),
  ).resolves.toEqual({ reportId, revision: revision + 1, title: "Report" });
});

it("classifies deeply nested document properties as invalid input", async () => {
  const { projectId, save } = await prepare();
  let properties: NonNullable<
    Parameters<typeof saveDraft>[0]["draft"]["documents"][number]["properties"]
  > = {};
  for (let depth = 0; depth < MAX_REPORT_NESTING * 100; depth += 1) {
    properties = { nested: properties };
  }
  await expect(
    save({
      projectId,
      title: "Report",
      draft: { ...draft, documents: [{ ...document, properties }] },
    }),
  ).rejects.toThrow(InvalidRequestError);
});

it("rejects conflicting edits and preserves pinned revisions", async () => {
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
    reason: expect.any(LangfuseConflictError),
  });
  const approved = await caller.validate(ref);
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
  await expect(
    caller.view({ ...ref, revision: approved.revision }),
  ).resolves.toMatchObject({
    document: { title: "Report" },
  });
});

it("opens an empty Inbox without exposing hidden documents and fails validation", async () => {
  const { caller, projectId, save } = await prepare();
  const { reportId } = await save({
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
});

it("shares and unshares reports with project members, enforces RBAC, and deletes orphaned reports on unshare", async () => {
  const { org, project } = await createOrgProjectAndApiKey();
  orgIds.push(org.id);

  const createCallerForRole = async (
    role: "OWNER" | "ADMIN" | "MEMBER" | "VIEWER" | "NONE",
    existingUser?: { id: string; email: string | null; name: string | null },
  ) => {
    const user =
      existingUser ??
      (await prisma.user.create({
        data: {
          email: `report-${role.toLowerCase()}-${randomUUID()}@langfuse.com`,
          name: `User ${role}`,
        },
      }));
    if (!existingUser) userIds.push(user.id);
    const session = createSession({
      user: { id: user.id, email: user.email, name: user.name },
      organizations: [
        {
          id: org.id,
          name: org.name,
          role: "MEMBER",
          projects: [{ id: project.id, name: project.name, role }],
        },
      ],
    });
    session.user.featureFlags.reports = true;
    const caller = appRouter.createCaller({
      ...createInnerTRPCContext({ session, headers: {} }),
      prisma,
    }).reports;
    return { user, session, caller };
  };

  const creator = await createCallerForRole("MEMBER");
  const teammate = await createCallerForRole("MEMBER");
  const viewer = await createCallerForRole("VIEWER");
  const admin = await createCallerForRole("ADMIN");
  const noAccess = await createCallerForRole("NONE");

  const { reportId } = await saveDraft({
    projectId: project.id,
    ownerId: creator.user.id,
    title: "Team report",
    draft,
    actor: {
      session: {
        ...creator.session,
        orgId: org.id,
        projectId: project.id,
      },
    },
  });
  const ref = { projectId: project.id, reportId };

  // Private by default: only creator sees it; teammate/admin get NOT_FOUND; NONE gets FORBIDDEN.
  await expect(
    teammate.caller.list({ projectId: project.id }),
  ).resolves.toEqual([]);
  await expect(teammate.caller.view(ref)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  await expect(admin.caller.unshare(ref)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });
  await expect(
    noAccess.caller.list({ projectId: project.id }),
  ).rejects.toMatchObject({
    code: "FORBIDDEN",
  });

  // Creator shares without needing prior validation.
  await expect(creator.caller.share(ref)).resolves.toEqual({
    reportId,
    visibility: "PROJECT",
  });

  // Teammate and viewer can now list, view, and read history, while NONE is still forbidden.
  // VIEWER lacks projectMembers:read so owner email is masked, whereas MEMBER sees it.
  const listed = await viewer.caller.list({ projectId: project.id });
  expect(listed).toEqual([
    expect.objectContaining({
      id: reportId,
      title: "Team report",
      visibility: "PROJECT",
      ownerId: creator.user.id,
      owner: expect.objectContaining({
        id: creator.user.id,
        name: "User MEMBER",
        email: null,
      }),
    }),
  ]);
  await expect(viewer.caller.view(ref)).resolves.toMatchObject({
    title: "Team report",
    visibility: "PROJECT",
    isOwner: false,
    isOrphaned: false,
    owner: expect.objectContaining({
      name: "User MEMBER",
      email: null,
    }),
  });
  await expect(
    teammate.caller.list({ projectId: project.id }),
  ).resolves.toEqual([
    expect.objectContaining({
      id: reportId,
      owner: expect.objectContaining({
        email: creator.user.email,
      }),
    }),
  ]);
  await expect(teammate.caller.view(ref)).resolves.toMatchObject({
    owner: expect.objectContaining({
      email: creator.user.email,
    }),
  });
  await expect(viewer.caller.history(ref)).resolves.toHaveLength(1);
  await expect(noAccess.caller.view(ref)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });

  // Non-owner MEMBER cannot share or unshare; viewer cannot share.
  await expect(teammate.caller.share(ref)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(teammate.caller.unshare(ref)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(viewer.caller.share(ref)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });

  // Creator with revoked reports:CUD (downgraded to VIEWER) cannot share, but report stays shared
  // and creator can still unshare their own report.
  const downgradedCreator = await createCallerForRole("VIEWER", creator.user);
  await expect(downgradedCreator.caller.share(ref)).rejects.toMatchObject({
    code: "FORBIDDEN",
  });
  await expect(downgradedCreator.caller.unshare(ref)).resolves.toEqual({
    reportId,
    outcome: "unshared",
    visibility: "PRIVATE",
  });
  await expect(viewer.caller.view(ref)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });

  // Re-share as creator, then admin with reports:unshare can unshare someone else's report.
  await creator.caller.share(ref);
  await expect(admin.caller.unshare(ref)).resolves.toEqual({
    reportId,
    outcome: "unshared",
    visibility: "PRIVATE",
  });
  await expect(admin.caller.view(ref)).rejects.toMatchObject({
    code: "NOT_FOUND",
  });

  // Re-share, create a second private report, then delete creator:
  // private report is deleted, shared report stays visible (orphaned), and admin unsharing deletes it.
  await creator.caller.share(ref);
  const { reportId: privateReportId } = await saveDraft({
    projectId: project.id,
    ownerId: creator.user.id,
    title: "Private report",
    draft,
    actor: {
      session: {
        ...creator.session,
        orgId: org.id,
        projectId: project.id,
      },
    },
  });
  const creatorAppCaller = appRouter.createCaller({
    ...createInnerTRPCContext({ session: creator.session, headers: {} }),
    prisma,
  });
  await creatorAppCaller.userAccount.delete();
  const creatorIndex = userIds.indexOf(creator.user.id);
  if (creatorIndex !== -1) userIds.splice(creatorIndex, 1);

  await expect(
    prisma.report.findUnique({ where: { id: privateReportId } }),
  ).resolves.toBeNull();

  await expect(admin.caller.view(ref)).resolves.toMatchObject({
    title: "Team report",
    visibility: "PROJECT",
    isOwner: false,
    isOrphaned: true,
    owner: null,
  });
  await expect(admin.caller.unshare(ref)).resolves.toEqual({
    reportId,
    outcome: "deleted",
  });
  await expect(
    prisma.report.findUnique({ where: { id: reportId } }),
  ).resolves.toBeNull();
});

it("validates cross-document links and rejects dangling document references", async () => {
  const { caller, projectId, save } = await prepare();
  const makeLinkDoc = (documentId: string, title: string, hrefs: string[]) => ({
    documentId,
    title,
    properties: {},
    jsonl: JSON.stringify({
      id: "links",
      schema: "text@1",
      props: {},
      content: [
        {
          type: "paragraph",
          content: hrefs.map((href, index) => ({
            type: "text",
            text: `link-${index}`,
            marks: [{ type: "link", attrs: { href } }],
          })),
        },
      ],
    }),
  });

  const { reportId, revision } = await save({
    projectId,
    title: "Cross-linked inbox",
    draft: {
      layout: { kind: "inbox", documents: ["doc-a", "doc-b"] },
      documents: [
        makeLinkDoc("doc-a", "Doc A", ["doc:doc-b", "./doc-b#section"]),
        makeLinkDoc("doc-b", "Doc B", ["doc:doc-a"]),
      ],
    },
  });
  const ref = { projectId, reportId };
  await expect(caller.validate(ref)).resolves.toEqual({ revision });

  const withFullUrl = await save({
    ...ref,
    baseRevision: revision,
    draft: {
      layout: { kind: "inbox", documents: ["doc-a", "doc-b"] },
      documents: [
        makeLinkDoc("doc-a", "Doc A", [
          `/project/${projectId}/reports/${reportId}/doc-b`,
        ]),
        makeLinkDoc("doc-b", "Doc B", ["doc:doc-a"]),
      ],
    },
  });
  await expect(caller.validate(ref)).resolves.toEqual({
    revision: withFullUrl.revision,
  });

  await save({
    ...ref,
    baseRevision: withFullUrl.revision,
    draft: {
      layout: { kind: "inbox", documents: ["doc-a", "doc-b"] },
      documents: [
        makeLinkDoc("doc-a", "Doc A", ["doc:missing-doc"]),
        makeLinkDoc("doc-b", "Doc B", ["doc:doc-a"]),
      ],
    },
  });
  await expect(caller.validate(ref)).rejects.toMatchObject({
    code: "BAD_REQUEST",
  });
});

it("withholds resolved trace and skill names in view without traces:read and skills:read", async () => {
  const { caller, projectId, save, session, user } = await prepare();
  const traceId = `trace-${randomUUID()}`;
  const skillName = `triage-skill-${randomUUID().slice(0, 8)}`;

  await createTracesCh([
    createTrace({
      id: traceId,
      project_id: projectId,
      name: "Refund escalation trace",
    }),
  ]);
  const skill = await prisma.skill.create({
    data: {
      projectId,
      createdBy: user.id,
      name: skillName,
      description: "Triage workflow",
      version: 1,
    },
  });

  const { reportId } = await save({
    projectId,
    title: "RBAC entity links",
    draft: {
      layout: { kind: "default" },
      documents: [
        {
          documentId: "main",
          title: "Main",
          properties: {},
          jsonl: JSON.stringify({
            id: "links",
            schema: "text@1",
            props: {},
            content: [
              {
                type: "paragraph",
                content: [
                  {
                    type: "text",
                    text: "trace",
                    marks: [
                      {
                        type: "link",
                        attrs: {
                          href: `/project/${projectId}/traces/${traceId}`,
                        },
                      },
                    ],
                  },
                  {
                    type: "text",
                    text: "skill",
                    marks: [
                      {
                        type: "link",
                        attrs: {
                          href: `/project/${projectId}/skills/${skill.id}`,
                        },
                      },
                    ],
                  },
                ],
              },
            ],
          }),
        },
      ],
    },
  });

  const fullView = await caller.view({
    projectId,
    reportId,
    readPath: "v3",
  });
  expect(fullView.resolvedEntities).toEqual({
    traces: { [traceId]: "Refund escalation trace" },
    observations: {},
    skills: { [skill.id]: skillName, [skillName]: skillName },
  });

  const restricted = appRouter.createCaller({
    ...createInnerTRPCContext({
      session: {
        ...session,
        policies: session.policies.map((policies) =>
          policies.map((policy) => ({
            ...policy,
            actions: policy.actions.filter(
              (action) => action !== "traces:read" && action !== "skills:read",
            ),
          })),
        ),
      },
      headers: {},
    }),
    prisma,
  }).reports;

  const restrictedView = await restricted.view({
    projectId,
    reportId,
    readPath: "v3",
  });
  expect(restrictedView.resolvedEntities).toEqual(
    EMPTY_RESOLVED_REPORT_ENTITY_LINKS,
  );
});

it("stores top-level cta@1 blocks and rejects cta@1 nested inside row@1", async () => {
  const { projectId, save, caller } = await prepare();
  const haloBlock = {
    id: "cta-halo",
    schema: "cta@1",
    props: {
      title: "Update the refund prompt",
      description: "Handle missing order IDs without retrying.",
      action: {
        kind: "halo",
        label: "Edit with Halo",
        prompt: "Update support/refund-v2 to ask for order ID confirmation.",
      },
    },
  };
  const codingAgentBlock = {
    id: "cta-coding-agent",
    schema: "cta@1",
    props: {
      title: "Fix lookup_order retry mapping",
      action: {
        kind: "coding_agent",
        prompt:
          "Return not_found as a terminal result in the lookup_order adapter.",
      },
    },
  };

  const { reportId } = await save({
    projectId,
    title: "CTA banner report",
    draft: {
      layout: { kind: "default" },
      documents: [
        {
          ...document,
          jsonl: [haloBlock, codingAgentBlock]
            .map((block) => JSON.stringify(block))
            .join("\n"),
        },
      ],
    },
  });

  const view = await caller.view({ projectId, reportId });
  expect(
    view.document?.jsonl.split("\n").map((line) => JSON.parse(line)),
  ).toEqual([haloBlock, codingAgentBlock]);

  await expect(
    save({
      projectId,
      reportId,
      baseRevision: 1,
      draft: {
        layout: { kind: "default" },
        documents: [
          {
            ...document,
            jsonl: JSON.stringify({
              id: "row-with-cta",
              schema: "row@1",
              props: { children: [haloBlock] },
            }),
          },
        ],
      },
    }),
  ).rejects.toThrow(InvalidRequestError);
});
