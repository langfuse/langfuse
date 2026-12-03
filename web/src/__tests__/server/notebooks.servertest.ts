import { prisma } from "@langfuse/shared/src/db";
import { createOrgProjectAndApiKey } from "@langfuse/shared/src/server";
import { afterEach, expect, it } from "vitest";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { authenticator } from "@/src/features/apiKey/authenticator";
import { getEnabledTool } from "@/src/features/mcp/server/tools";
import { appRouter } from "@/src/server/api/root";
import { createInnerTRPCContext } from "@/src/server/api/trpc";

const orgIds: string[] = [];

afterEach(async () => {
  await prisma.organization.deleteMany({
    where: { id: { in: orgIds.splice(0) } },
  });
});

async function prepare() {
  const { org, project, auth, publicKey } = await createOrgProjectAndApiKey();
  orgIds.push(org.id);
  const session = createSession({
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

it("rejects stale approvals and conflicting edits and preserves pinned publications", async () => {
  const { caller, projectId } = await prepare();
  const { notebookId } = await caller.save({
    projectId,
    title: "Report",
    draft,
  });
  const ref = { projectId, notebookId };
  const approval = await caller.validate(ref);
  const edit = { ...ref, draft, baseRevision: approval.revision };
  const results = await Promise.allSettled([
    caller.save(edit),
    caller.save(edit),
  ]);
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
  await caller.save({
    ...ref,
    baseRevision: approved.revision,
    draft: {
      ...draft,
      documents: [{ ...document, title: "New draft" }],
    },
  });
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
  const { caller, projectId } = await prepare();
  const { notebookId } = await caller.save({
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
