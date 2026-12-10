import { TRPCError } from "@trpc/server";
import { InvalidRequestError } from "@langfuse/shared";
import { type Prisma, prisma } from "@langfuse/shared/src/db";
import { planReportChart } from "../../fns/planReportChart";
import { prepareExecuteQuery } from "@langfuse/shared/query/server";
import { validatePublicApiObservationsFilters } from "@langfuse/shared/src/server";
import {
  auditLog,
  type AuditLogActor,
} from "@/src/features/audit-logs/auditLog";
import { type z } from "zod";
import { decodeReportBlockLine } from "../../fns/decodeReportBlockLine";
import {
  hasValidDocumentPropertyDepth,
  MAIN_REPORT_DOCUMENT,
  MAX_REPORT_BLOCKS,
  MAX_REPORT_DOCUMENT_BYTES,
  MAX_REPORT_NESTING,
  type reportDraftSchema,
  reportLayoutSchema,
  storedReportBlockSchema,
} from "../../schema";

type Draft = z.output<typeof reportDraftSchema>;
type ReportOwner = { projectId: string; ownerId: string };
type ReportRef = ReportOwner & { reportId: string };

export function visibleDocuments(layout: Draft["layout"]) {
  return layout.kind === "default" ? [MAIN_REPORT_DOCUMENT] : layout.documents;
}

async function validateDocument(
  content: string | Prisma.JsonArray,
  projectId: string,
) {
  const isJsonl = typeof content === "string";
  if (isJsonl && content.includes("\0")) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Document cannot contain NUL.",
    });
  }
  if (isJsonl && Buffer.byteLength(content) > MAX_REPORT_DOCUMENT_BYTES) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Document is too large.",
    });
  }
  const ids = new Set<string>();
  const blocks: z.output<typeof storedReportBlockSchema>[] = [];
  const liveBlocks: { blockId: string; definition: string }[] = [];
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
  function checkIds(block: z.output<typeof storedReportBlockSchema>): void {
    if (ids.has(block.id)) throw new Error(`Duplicate block ID: ${block.id}`);
    ids.add(block.id);
    if (ids.size > MAX_REPORT_BLOCKS) throw new Error("Too many blocks.");
    if (block.schema === "row@1") block.props.children.forEach(checkIds);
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
    if (
      block.schema === "chart@1" ||
      (block.schema === "table@1" && "source" in block.props)
    ) {
      liveBlocks.push({ blockId: block.id, definition: JSON.stringify(block) });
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
      const block = storedReportBlockSchema.parse(value);
      checkIds(block);
      blocks.push(block);
    } catch (cause) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: `Invalid block ${isJsonl ? "on line " : "at position "}${index + 1}: ${cause instanceof Error ? cause.message : "invalid block data"}`,
        cause,
      });
    }
  }
  for (const { query, version, homeScoreFilters } of chartQueries) {
    if (homeScoreFilters) continue;
    try {
      await prepareExecuteQuery({
        projectId,
        query,
        version,
        enableSingleLevelOptimization: version === "v2",
      });
    } catch (cause) {
      if (!(cause instanceof InvalidRequestError)) throw cause;
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: cause.message,
        cause,
      });
    }
  }
  return { blocks, liveBlocks };
}

const documents = {
  orderBy: { documentId: "asc" },
  select: {
    reportId: true,
    revision: true,
    documentId: true,
    title: true,
    properties: true,
    blocks: true,
  },
} as const;

async function lockReport(tx: Prisma.TransactionClient, ref: ReportRef) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM reports WHERE id = ${ref.reportId}
    AND project_id = ${ref.projectId} AND owner_id = ${ref.ownerId} FOR UPDATE
  `;
  if (rows.length === 0) throw new TRPCError({ code: "NOT_FOUND" });
}

function latestRevisionNumber(tx: Prisma.TransactionClient, ref: ReportRef) {
  return tx.reportRevision.findFirstOrThrow({
    where: {
      reportId: ref.reportId,
      report: { projectId: ref.projectId, ownerId: ref.ownerId },
    },
    orderBy: { number: "desc" },
    select: { number: true },
  });
}

async function validatePublication(
  revision: Awaited<ReturnType<typeof readLatestDraft>>,
  projectId: string,
) {
  const layout = reportLayoutSchema.parse(revision.layout);
  const visible = new Set(visibleDocuments(layout));
  if (
    visible.size !== revision.documents.length ||
    revision.documents.some(({ documentId }) => !visible.has(documentId))
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "All documents must be reachable before publication.",
    });
  }
  for (const { blocks } of revision.documents) {
    if (!Array.isArray(blocks))
      throw new TRPCError({ code: "INTERNAL_SERVER_ERROR" });
    await validateDocument(blocks, projectId);
  }
}

function validateDocumentProperties(
  properties: Draft["documents"][number]["properties"],
) {
  if (!hasValidDocumentPropertyDepth(properties)) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Document properties are nested too deeply.",
    });
  }
  if (
    Buffer.byteLength(JSON.stringify(properties)) > MAX_REPORT_DOCUMENT_BYTES
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Document properties are too large.",
    });
  }
  // PostgreSQL JSONB cannot represent NUL in a key or string.
  const values: unknown[] = [properties];
  while (values.length > 0) {
    const value = values.pop();
    if (typeof value === "string" && value.includes("\0")) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Document properties cannot contain NUL.",
      });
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
    throw new TRPCError({ code: "BAD_REQUEST", message: issues.join("; ") });
  }
}

async function validateDraft(draft: Draft, projectId: string) {
  const documentIds = new Set(
    draft.documents.map(({ documentId }) => documentId),
  );
  if (visibleDocuments(draft.layout).some((id) => !documentIds.has(id))) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Layout references a missing document.",
    });
  }
  const documents = [];
  for (const { jsonl, ...document } of draft.documents) {
    const { blocks, liveBlocks } = await validateDocument(jsonl, projectId);
    validateDocumentProperties(document.properties);
    documents.push({
      ...document,
      blocks,
      liveBlocks: { createMany: { data: liveBlocks } },
    });
  }
  validatePropertyRules(draft);
  return documents;
}

async function prepareExistingReportRevision(
  tx: Prisma.TransactionClient,
  ref: ReportRef,
  baseRevision: number | undefined,
) {
  await lockReport(tx, ref);
  const latest = await latestRevisionNumber(tx, ref);
  if (baseRevision !== latest.number) {
    throw new TRPCError({
      code: "CONFLICT",
      message: "The report has changed. Reload before saving.",
    });
  }
  await tx.report.update({
    where: {
      id: ref.reportId,
      projectId: ref.projectId,
      ownerId: ref.ownerId,
    },
    data: { updatedAt: new Date() },
  });
  return { reportId: ref.reportId, number: latest.number + 1 };
}

async function prepareFirstReportRevision(
  tx: Prisma.TransactionClient,
  owner: ReportOwner,
  title: string | undefined,
) {
  if (!title) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "A report title is required.",
    });
  }
  const report = await tx.report.create({ data: { ...owner, title } });
  return { reportId: report.id, number: 1 };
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
  if (input.reportId && input.title !== undefined) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Report titles cannot be changed.",
    });
  }
  if (!input.reportId && input.baseRevision !== undefined) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "A base revision requires an existing report.",
    });
  }
  const documents = await validateDraft(input.draft, input.projectId);
  return prisma.$transaction(async (tx) => {
    const { reportId, number } = input.reportId
      ? await prepareExistingReportRevision(
          tx,
          {
            projectId: input.projectId,
            reportId: input.reportId,
            ownerId: input.ownerId,
          },
          input.baseRevision,
        )
      : await prepareFirstReportRevision(
          tx,
          { projectId: input.projectId, ownerId: input.ownerId },
          input.title,
        );
    await tx.reportRevision.create({
      data: {
        reportId,
        number,
        editedAt: new Date(),
        layout: input.draft.layout,
        documents: { create: documents },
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
    return { reportId, revision: number };
  });
}

export async function validateReport(ref: ReportRef) {
  const revision = await readLatestDraft(ref);
  await validatePublication(revision, ref.projectId);
  return { revision: revision.number };
}

export async function readLatestDraft(ref: ReportRef) {
  const revision = await prisma.reportRevision.findFirst({
    where: {
      reportId: ref.reportId,
      report: { projectId: ref.projectId, ownerId: ref.ownerId },
    },
    orderBy: { number: "desc" },
    include: { documents },
  });
  if (!revision)
    throw new TRPCError({ code: "NOT_FOUND", message: "Report not found." });
  return revision;
}

export async function publishReport(
  ref: ReportRef & {
    revision: number;
    actor: AuditLogActor;
  },
) {
  return prisma.$transaction(async (tx) => {
    await lockReport(tx, ref);
    const revision = await tx.reportRevision.findUnique({
      where: {
        reportId_number: { reportId: ref.reportId, number: ref.revision },
        report: { projectId: ref.projectId, ownerId: ref.ownerId },
      },
      include: { documents },
    });
    if (!revision) throw new TRPCError({ code: "NOT_FOUND" });
    const result = {
      revision: revision.number,
      url: `/project/${encodeURIComponent(ref.projectId)}/reports/${encodeURIComponent(ref.reportId)}?revision=${revision.number}`,
    };
    const latest = await latestRevisionNumber(tx, ref);
    if (revision.number !== latest.number) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "The draft has changed. Validate it before publishing again.",
      });
    }
    if (revision.publishedAt) return result;
    await validatePublication(revision, ref.projectId);
    await tx.reportRevision.update({
      where: {
        reportId_number: {
          reportId: ref.reportId,
          number: revision.number,
        },
        report: { projectId: ref.projectId, ownerId: ref.ownerId },
      },
      data: { publishedAt: new Date() },
    });
    await auditLog(
      {
        ...ref.actor,
        projectId: ref.projectId,
        resourceType: "report",
        resourceId: ref.reportId,
        action: "publish",
        after: { revision: ref.revision },
      },
      tx,
    );
    return result;
  });
}
