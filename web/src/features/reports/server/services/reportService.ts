import { isDeepStrictEqual } from "node:util";
import {
  ForbiddenError,
  InternalServerError,
  InvalidRequestError,
  LangfuseConflictError,
  LangfuseNotFoundError,
  parseReportLink,
} from "@langfuse/shared";
import {
  type Prisma,
  type ReportVisibility,
  prisma,
} from "@langfuse/shared/src/db";
import { planReportChart } from "../../fns/planReportChart";
import { reportTextSchema } from "../../reportTextSchema";
import { prepareExecuteQuery } from "@langfuse/shared/query/server";
import { validatePublicApiObservationsFilters } from "@langfuse/shared/src/server";
import { env } from "@/src/env.mjs";
import {
  auditLog,
  type AuditLogActor,
} from "@/src/features/audit-logs/auditLog";
import { type z } from "zod";
import { decodeReportBlockLine } from "../../fns/decodeReportBlockLine";
import { collectReportBlockLinkHrefs } from "../../fns/collectReportBlockLinkHrefs";
import { visibleDocuments } from "../../fns/visibleDocuments";
import {
  hasValidDocumentPropertyDepth,
  MAX_REPORT_BLOCKS,
  MAX_REPORT_DOCUMENT_BYTES,
  MAX_REPORT_NESTING,
  type ReportDraftSchema,
  ReportLayoutSchema,
  StoredReportBlockSchema,
} from "../../schema";
import { getReportAppOrigin } from "./reportEntityLinksService";
import { readRevisionDocuments } from "./reportDocuments";
import { buildReadableReportWhere } from "../fns/buildReadableReportWhere";
import { validateTableColumnLengths } from "../fns/validateTableColumnLengths";

type Draft = z.output<typeof ReportDraftSchema>;
type ReportOwner = { projectId: string; ownerId: string };
type ReportRef = ReportOwner & { reportId: string };
type DraftReadRef = { projectId: string; reportId: string } & (
  | { access: "owner"; ownerId: string }
  | { access: "readable"; viewerId: string }
);

async function validateDocument(
  content: string | Prisma.JsonArray,
  projectId: string,
) {
  const isJsonl = typeof content === "string";
  if (isJsonl && content.includes("\0")) {
    throw new InvalidRequestError("Document cannot contain NUL.");
  }
  if (isJsonl && Buffer.byteLength(content) > MAX_REPORT_DOCUMENT_BYTES) {
    throw new InvalidRequestError("Document is too large.");
  }
  const ids = new Set<string>();
  const blocks: z.output<typeof StoredReportBlockSchema>[] = [];
  function visit(value: unknown, depth: number): void {
    if (depth > MAX_REPORT_NESTING)
      throw new Error("Document is nested too deeply.");
    if (typeof value === "string" && /[\0\uD800-\uDFFF]/u.test(value))
      throw new Error("Document contains an unsupported Unicode character.");
    if (typeof value !== "object" || value === null) return;
    for (const [key, child] of Object.entries(value)) {
      if (/[\0\uD800-\uDFFF]/u.test(key))
        throw new Error("Document contains an unsupported Unicode character.");
      visit(child, depth + 1);
    }
  }
  const chartQueries: ReturnType<typeof planReportChart>["queries"] = [];
  function checkIds(
    block: z.output<typeof StoredReportBlockSchema>,
    insideRow: boolean,
  ): void {
    if (ids.has(block.id)) throw new Error(`Duplicate block ID: ${block.id}`);
    ids.add(block.id);
    if (ids.size > MAX_REPORT_BLOCKS) throw new Error("Too many blocks.");
    if (block.schema === "cta@1" && insideRow) {
      throw new Error("CTA banners cannot be nested inside row blocks.");
    }
    if (block.schema === "row@1") {
      block.props.children.forEach((child) => checkIds(child, true));
    }
    if (block.schema === "text@1") {
      try {
        reportTextSchema
          .nodeFromJSON({ type: "doc", content: block.content })
          .check();
      } catch (error) {
        throw new Error(
          `Invalid text content in block '${block.id}': ${error instanceof Error ? error.message : "invalid document"}`,
          { cause: error },
        );
      }
    }
    if (block.schema === "chart@1") {
      chartQueries.push(...planReportChart(block).queries);
    }
    if (block.schema === "table@1" && "source" in block.props) {
      const { name, filters } = block.props.source.query;
      validatePublicApiObservationsFilters({
        projectId,
        params: { name },
        advancedFilters: filters,
      });
    }
  }
  const entries = isJsonl ? content.split("\n") : content;
  for (const [index, entry] of entries.entries()) {
    try {
      let value: unknown = entry;
      if (isJsonl) {
        const decoded = decodeReportBlockLine(String(entry));
        if (decoded.kind === "empty") continue;
        if (decoded.kind === "invalid") throw decoded.error;
        value = decoded.value;
      }
      visit(value, 0);
      const block = StoredReportBlockSchema.parse(value);
      checkIds(block, false);
      blocks.push(block);
    } catch (cause) {
      throw new InvalidRequestError(
        `Invalid block ${isJsonl ? "on line " : "at position "}${index + 1}: ${cause instanceof Error ? cause.message : "invalid block data"}`,
      );
    }
  }
  for (const { query, version, homeScoreFilters } of chartQueries) {
    if (homeScoreFilters) continue;
    await prepareExecuteQuery({
      projectId,
      query,
      version,
      enableSingleLevelOptimization: version === "v2",
    });
  }
  return blocks;
}

async function lockReport(tx: Prisma.TransactionClient, ref: ReportRef) {
  const [report] = await tx.$queryRaw<{ title: string }[]>`
    SELECT title FROM reports WHERE id = ${ref.reportId}
    AND project_id = ${ref.projectId} AND owner_id = ${ref.ownerId} FOR UPDATE
  `;
  if (!report) throw new LangfuseNotFoundError();
  return report;
}

function latestRevisionNumber(tx: Prisma.TransactionClient, ref: ReportRef) {
  return tx.reportVersion.findFirstOrThrow({
    where: {
      reportId: ref.reportId,
      report: { projectId: ref.projectId, ownerId: ref.ownerId },
    },
    orderBy: { version: "desc" },
    select: { version: true },
  });
}

async function validateRevision(
  revision: Awaited<ReturnType<typeof readLatestDraft>>,
  projectId: string,
) {
  const layout = ReportLayoutSchema.parse(revision.layout);
  const visible = new Set(visibleDocuments(layout));
  if (
    visible.size !== revision.documents.length ||
    revision.documents.some(({ documentId }) => !visible.has(documentId))
  ) {
    throw new InvalidRequestError(
      "All documents must be reachable in the report layout.",
    );
  }
  const documentIds = new Set(
    revision.documents.map(({ documentId }) => documentId),
  );
  const linkContext = {
    projectId,
    reportId: revision.reportId,
    origin: getReportAppOrigin(),
    basePath: env.NEXT_PUBLIC_BASE_PATH,
  };
  const warnings: string[] = [];
  for (const { documentId, blocks } of revision.documents) {
    if (!Array.isArray(blocks)) throw new InternalServerError();
    const validatedBlocks = await validateDocument(blocks, projectId);
    for (const { blockId, href } of collectReportBlockLinkHrefs(
      validatedBlocks,
    )) {
      const parsed = parseReportLink(href, linkContext);
      if (parsed.kind === "document" && !documentIds.has(parsed.documentId)) {
        throw new InvalidRequestError(
          `Document '${documentId}' block '${blockId}' links to missing document '${parsed.documentId}'.`,
        );
      }
    }
    warnings.push(
      ...validateTableColumnLengths({ documentId, blocks: validatedBlocks }),
    );
  }
  return warnings;
}

function validateDocumentProperties(
  properties: Draft["documents"][number]["properties"],
) {
  if (!hasValidDocumentPropertyDepth(properties)) {
    throw new InvalidRequestError("Document properties are nested too deeply.");
  }
  if (
    Buffer.byteLength(JSON.stringify(properties)) > MAX_REPORT_DOCUMENT_BYTES
  ) {
    throw new InvalidRequestError("Document properties are too large.");
  }
  // PostgreSQL JSONB rejects NUL and unpaired surrogates.
  const values: unknown[] = [properties];
  while (values.length > 0) {
    const value = values.pop();
    if (typeof value === "string" && /[\0\uD800-\uDFFF]/u.test(value)) {
      throw new InvalidRequestError(
        "Document properties contain an unsupported Unicode character.",
      );
    }
    if (value !== null && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) values.push(key, child);
    }
  }
}

function validatePropertyRules({ layout, documents }: Draft) {
  const rules = layout.propertySchema;
  if (!rules) return;

  const issues: string[] = [];
  for (const { documentId, properties } of documents) {
    for (const key of Object.keys(properties)) {
      if (!Object.hasOwn(rules, key)) {
        issues.push(`${documentId}.${key}: undeclared property`);
      }
    }
    for (const [key, rule] of Object.entries(rules)) {
      const path = `${documentId}.${key}`;
      if (!Object.hasOwn(properties, key)) {
        if (rule.required) issues.push(`${path}: required`);
        continue;
      }

      const value = properties[key];
      if (rule.type === "enum") {
        if (typeof value !== "string" || !rule.values?.includes(value)) {
          issues.push(
            `${path}: expected one of ${JSON.stringify(rule.values)}`,
          );
        }
      } else if (typeof value !== rule.type) {
        issues.push(`${path}: expected ${rule.type}`);
      } else if (typeof value === "number") {
        if (rule.min !== undefined && value < rule.min) {
          issues.push(`${path}: must be at least ${rule.min}`);
        }
        if (rule.max !== undefined && value > rule.max) {
          issues.push(`${path}: must be at most ${rule.max}`);
        }
      }
    }
  }
  if (issues.length > 0) {
    throw new InvalidRequestError(issues.join("; "));
  }
}

async function validateDraft(draft: Draft, projectId: string) {
  const documentIds = new Set(
    draft.documents.map(({ documentId }) => documentId),
  );
  if (documentIds.size !== draft.documents.length) {
    throw new InvalidRequestError("Duplicate document IDs.");
  }
  if (visibleDocuments(draft.layout).some((id) => !documentIds.has(id))) {
    throw new InvalidRequestError("Layout references a missing document.");
  }
  const documents = [];
  for (const { jsonl, ...document } of draft.documents) {
    const blocks = await validateDocument(jsonl, projectId);
    validateDocumentProperties(document.properties);
    documents.push({
      ...document,
      blocks,
    });
  }
  validatePropertyRules(draft);
  return documents;
}

async function prepareExistingReportRevision(
  tx: Prisma.TransactionClient,
  ref: ReportRef,
  baseRevision: number | undefined,
  title: string | undefined,
) {
  const report = await lockReport(tx, ref);
  if (title !== undefined && title !== report.title) {
    throw new InvalidRequestError("Report titles cannot be changed.");
  }
  const latest = await latestRevisionNumber(tx, ref);
  if (baseRevision !== latest.version) {
    throw new LangfuseConflictError(
      "The report has changed. Reload before saving.",
    );
  }
  await tx.report.update({
    where: {
      id: ref.reportId,
      projectId: ref.projectId,
      ownerId: ref.ownerId,
    },
    data: { updatedAt: new Date() },
  });
  return {
    reportId: ref.reportId,
    number: latest.version + 1,
    title: report.title,
  };
}

async function prepareFirstReportRevision(
  tx: Prisma.TransactionClient,
  owner: ReportOwner,
  title: string | undefined,
) {
  if (!title) {
    throw new InvalidRequestError("A report title is required.");
  }
  const report = await tx.report.create({ data: { ...owner, title } });
  return { reportId: report.id, number: 1, title: report.title };
}

export async function saveDraft(
  input: ReportOwner & {
    reportId?: string;
    title?: string;
    baseRevision?: number;
    actor: AuditLogActor;
    draft: Draft;
  },
) {
  if (!input.reportId && input.baseRevision !== undefined) {
    throw new InvalidRequestError(
      "A base revision requires an existing report.",
    );
  }
  const documents = await validateDraft(input.draft, input.projectId);
  return prisma.$transaction(async (tx) => {
    const { reportId, number, title } = input.reportId
      ? await prepareExistingReportRevision(
          tx,
          {
            projectId: input.projectId,
            reportId: input.reportId,
            ownerId: input.ownerId,
          },
          input.baseRevision,
          input.title,
        )
      : await prepareFirstReportRevision(
          tx,
          { projectId: input.projectId, ownerId: input.ownerId },
          input.title,
        );
    const previous = new Map(
      (number === 1
        ? []
        : await readRevisionDocuments(tx, reportId, number - 1, true)
      ).map((document) => [document.documentId, document]),
    );
    const changed = documents.filter((document) => {
      const before = previous.get(document.documentId);
      previous.delete(document.documentId);
      return (
        !before ||
        before.title !== document.title ||
        !isDeepStrictEqual(before.properties, document.properties) ||
        !isDeepStrictEqual(before.blocks, document.blocks)
      );
    });
    const deleted = [...previous.keys()].map((documentId) => ({
      documentId,
      deleted: true,
      title: "",
      properties: {},
      blocks: [],
    }));
    await tx.reportVersion.create({
      data: {
        reportId,
        version: number,
        editedAt: new Date(),
        layout: input.draft.layout,
        documents: { create: [...changed, ...deleted] },
      },
    });
    await auditLog(
      {
        ...input.actor,
        projectId: input.projectId,
        resourceType: "report",
        resourceId: reportId,
        action: input.reportId ? "saveDraft" : "create",
        after: { revision: number },
      },
      tx,
    );
    return { reportId, revision: number, title };
  });
}

async function lockProjectReport(
  tx: Prisma.TransactionClient,
  ref: { projectId: string; reportId: string },
) {
  const [report] = await tx.$queryRaw<
    { ownerId: string | null; visibility: ReportVisibility }[]
  >`
    SELECT owner_id AS "ownerId", visibility
    FROM reports
    WHERE id = ${ref.reportId} AND project_id = ${ref.projectId}
    FOR UPDATE
  `;
  return report ?? null;
}

export async function shareReport(input: {
  projectId: string;
  reportId: string;
  userId: string;
  actor: AuditLogActor;
}) {
  return prisma.$transaction(async (tx) => {
    const report = await lockProjectReport(tx, input);
    if (
      !report ||
      (report.visibility === "PRIVATE" && report.ownerId !== input.userId)
    ) {
      throw new LangfuseNotFoundError("Report not found.");
    }
    if (report.ownerId !== input.userId) {
      throw new ForbiddenError(
        "Only the report creator can share this report.",
      );
    }
    if (report.visibility === "PROJECT") {
      return { reportId: input.reportId, visibility: "PROJECT" as const };
    }
    await tx.report.update({
      where: { id: input.reportId, projectId: input.projectId },
      data: { visibility: "PROJECT" },
    });
    await auditLog(
      {
        ...input.actor,
        projectId: input.projectId,
        resourceType: "report",
        resourceId: input.reportId,
        action: "share",
        before: { visibility: report.visibility },
        after: { visibility: "PROJECT" },
      },
      tx,
    );
    return { reportId: input.reportId, visibility: "PROJECT" as const };
  });
}

export async function unshareReport(input: {
  projectId: string;
  reportId: string;
  userId: string;
  canUnshareAny: boolean;
  actor: AuditLogActor;
}): Promise<
  | { reportId: string; outcome: "unshared"; visibility: "PRIVATE" }
  | { reportId: string; outcome: "deleted" }
> {
  return prisma.$transaction(async (tx) => {
    const report = await lockProjectReport(tx, input);
    if (
      !report ||
      (report.visibility === "PRIVATE" && report.ownerId !== input.userId)
    ) {
      throw new LangfuseNotFoundError("Report not found.");
    }
    if (report.ownerId !== input.userId && !input.canUnshareAny) {
      throw new ForbiddenError(
        "You do not have permission to unshare this report.",
      );
    }
    if (report.ownerId === null) {
      await tx.report.delete({
        where: { id: input.reportId, projectId: input.projectId },
      });
      await auditLog(
        {
          ...input.actor,
          projectId: input.projectId,
          resourceType: "report",
          resourceId: input.reportId,
          action: "delete",
          before: { visibility: report.visibility, ownerId: null },
          after: null,
        },
        tx,
      );
      return { reportId: input.reportId, outcome: "deleted" };
    }
    if (report.visibility === "PRIVATE") {
      return {
        reportId: input.reportId,
        outcome: "unshared",
        visibility: "PRIVATE",
      };
    }
    await tx.report.update({
      where: { id: input.reportId, projectId: input.projectId },
      data: { visibility: "PRIVATE" },
    });
    await auditLog(
      {
        ...input.actor,
        projectId: input.projectId,
        resourceType: "report",
        resourceId: input.reportId,
        action: "unshare",
        before: { visibility: report.visibility },
        after: { visibility: "PRIVATE" },
      },
      tx,
    );
    return {
      reportId: input.reportId,
      outcome: "unshared",
      visibility: "PRIVATE",
    };
  });
}

export async function validateReport(ref: {
  projectId: string;
  reportId: string;
  viewerId: string;
}) {
  const revision = await readLatestDraft({
    projectId: ref.projectId,
    reportId: ref.reportId,
    access: "readable",
    viewerId: ref.viewerId,
  });
  const warnings = await validateRevision(revision, ref.projectId);
  return warnings.length > 0
    ? { revision: revision.version, warnings }
    : { revision: revision.version };
}

export async function readLatestDraft(ref: DraftReadRef) {
  const reportWhere =
    ref.access === "owner"
      ? { projectId: ref.projectId, ownerId: ref.ownerId }
      : buildReadableReportWhere(ref.projectId, ref.viewerId);
  const revision = await prisma.reportVersion.findFirst({
    where: {
      reportId: ref.reportId,
      report: reportWhere,
    },
    orderBy: { version: "desc" },
  });
  if (!revision) throw new LangfuseNotFoundError("Report not found.");
  const documents = await readRevisionDocuments(
    prisma,
    revision.reportId,
    revision.version,
    true,
  );
  return { ...revision, documents };
}

export async function deleteReport(
  input: ReportRef & { actor: AuditLogActor },
) {
  return prisma.$transaction(async (tx) => {
    const report = await lockReport(tx, input);
    await tx.report.delete({
      where: {
        id: input.reportId,
        projectId: input.projectId,
        ownerId: input.ownerId,
      },
    });
    await auditLog(
      {
        ...input.actor,
        projectId: input.projectId,
        resourceType: "report",
        resourceId: input.reportId,
        action: "delete",
        before: { title: report.title },
      },
      tx,
    );
    return { reportId: input.reportId };
  });
}
