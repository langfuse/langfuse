import {
  assertUnreachable,
  type AuditLogResourceRef,
  InvalidRequestError,
  LangfuseNotFoundError,
  type Plan,
} from "@langfuse/shared";
import { singleChart } from "@langfuse/shared/dashboards";
import { type prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";
import {
  type AccessAuditRecorder,
  namesPossibleId,
} from "@/src/features/audit-logs/server/auditedQuery";
import { applyMultiQueryFormulas } from "@/src/features/dashboard-blocks/multi-query/multiQueryFormulas";
import { normalizeMultiQueryResults } from "@/src/features/dashboard-blocks/multi-query/multiQueryModel";
import { isLiveTableProps } from "../../fns/isLiveTableProps";
import { planReportChart } from "../../fns/planReportChart";
import { visibleDocuments } from "../../fns/visibleDocuments";
import {
  MAX_REPORT_NESTING,
  type ReportBlock,
  ReportLayoutSchema,
  ReportRowEnvelopeSchema,
  StoredReportBlockSchema,
} from "../../schema";
import { env } from "@/src/env.mjs";
import { MAX_EXPORT_LIVE_BLOCKS } from "../exportLimits";
import { type ReportExportSnapshot } from "../fns/buildReportMarkdownExport";
import { type ReportExportDocument } from "../fns/serializeReportDocumentToMarkdown";
import { queryReportChart, queryReportTable } from "./reportBlockService";
import { buildReadableReportWhere } from "../fns/buildReadableReportWhere";
import { readRevisionDocuments } from "./reportDocuments";
import { getReportAppOrigin } from "./reportEntityLinksService";

const MAX_LIVE_BLOCK_CONCURRENCY = 4;

const REPORT_DOCUMENT_NOT_FOUND_MESSAGE = "Report document not found.";
const NO_VISIBLE_DOCUMENTS_MESSAGE =
  "This report has no visible documents to export.";
const CHART_UNAVAILABLE_REASON = "Chart unavailable.";

type ReportLayout = ReturnType<typeof ReportLayoutSchema.parse>;
type ResolvedReportExportBlock = ReportExportDocument["resolvedBlocks"][string];

type ChartBlock = Extract<ReportBlock, { schema: "chart@1" }>;
type TableBlock = Extract<ReportBlock, { schema: "table@1" }>;
type LiveTableBlock = TableBlock & {
  props: Extract<TableBlock["props"], { source: unknown }>;
};

type LiveBlockTask = {
  documentIndex: number;
  block: ChartBlock | LiveTableBlock;
};

type RevisionDocument = Awaited<
  ReturnType<typeof readRevisionDocuments>
>[number];

type ReportExportTarget =
  | { kind: "all" }
  | { kind: "single"; documentId?: string };

function collectLiveBlocks(
  value: unknown,
  depth: number,
  documentIndex: number,
  tasks: LiveBlockTask[],
): void {
  if (depth > MAX_REPORT_NESTING) return;
  const row = ReportRowEnvelopeSchema.safeParse(value);
  if (row.success) {
    for (const child of row.data.props.children) {
      collectLiveBlocks(child, depth + 1, documentIndex, tasks);
    }
    return;
  }
  const parsed = StoredReportBlockSchema.safeParse(value);
  if (!parsed.success) return;
  if (parsed.data.schema === "chart@1") {
    tasks.push({ documentIndex, block: parsed.data });
    return;
  }
  if (parsed.data.schema === "table@1" && isLiveTableProps(parsed.data.props)) {
    tasks.push({
      documentIndex,
      block: { ...parsed.data, props: parsed.data.props },
    });
  }
}

function throwMissingVisibleDocumentsError(layout: ReportLayout): never {
  if (layout.kind === "inbox") {
    throw new InvalidRequestError(NO_VISIBLE_DOCUMENTS_MESSAGE);
  }
  throw new LangfuseNotFoundError(REPORT_DOCUMENT_NOT_FOUND_MESSAGE);
}

function selectExportDocuments(
  visible: RevisionDocument[],
  layout: ReportLayout,
  target: ReportExportTarget,
): [RevisionDocument, ...RevisionDocument[]] {
  if (target.kind === "single") {
    if (target.documentId !== undefined) {
      const match = visible.find((doc) => doc.documentId === target.documentId);
      if (!match) {
        throw new LangfuseNotFoundError(REPORT_DOCUMENT_NOT_FOUND_MESSAGE);
      }
      return [match];
    }
    const [first] = visible;
    if (!first) throwMissingVisibleDocumentsError(layout);
    return [first];
  }
  if (target.kind === "all") {
    const [first, ...rest] = visible;
    if (!first) throwMissingVisibleDocumentsError(layout);
    return [first, ...rest];
  }
  return assertUnreachable(target);
}

function getPreconditionFailure(
  block: ChartBlock | LiveTableBlock,
  access: {
    liveAccessEnabled: boolean;
    hasMetricsRead: boolean;
    hasTracesRead: boolean;
  },
): ResolvedReportExportBlock | null {
  if (block.schema === "chart@1") {
    if (!access.liveAccessEnabled) {
      return {
        kind: "chart",
        status: "unavailable",
        reason: "Chart unavailable (requires v4 events mode).",
      };
    }
    if (!access.hasMetricsRead) {
      return {
        kind: "chart",
        status: "unavailable",
        reason: "Chart unavailable (missing metrics:read permission).",
      };
    }
    return null;
  }

  if (block.schema === "table@1") {
    if (!access.liveAccessEnabled) {
      return {
        kind: "liveTable",
        status: "unavailable",
        reason: "Observations unavailable (requires v4 events mode).",
      };
    }
    if (!access.hasTracesRead) {
      return {
        kind: "liveTable",
        status: "unavailable",
        reason: "Observations unavailable (missing traces:read permission).",
      };
    }
    return null;
  }

  return assertUnreachable(block);
}

function getBudgetExceededResult(
  block: ChartBlock | LiveTableBlock,
): ResolvedReportExportBlock {
  if (block.schema === "chart@1") {
    return {
      kind: "chart",
      status: "unavailable",
      reason: "Chart unavailable (export live-block limit reached).",
    };
  }
  if (block.schema === "table@1") {
    return {
      kind: "liveTable",
      status: "unavailable",
      reason: "Observations unavailable (export live-block limit reached).",
    };
  }
  return assertUnreachable(block);
}

async function resolveChartBlock({
  projectId,
  reportId,
  documentId,
  block,
  plan,
}: {
  projectId: string;
  reportId: string;
  documentId: string;
  block: ChartBlock;
  plan: Plan | null;
}): Promise<ResolvedReportExportBlock> {
  try {
    const config = singleChart(block.props.config);
    const planned = planReportChart(block);
    const rows = await queryReportChart(projectId, block, plan);
    const normalized = normalizeMultiQueryResults(
      planned,
      planned.queries.map((_, index) => ({
        data: rows[index],
        isPending: false,
        isError: false,
        error: null,
      })),
    );
    const result = applyMultiQueryFormulas(config, normalized, "v4");
    if (result.status === "error") {
      return {
        kind: "chart",
        status: "unavailable",
        reason: CHART_UNAVAILABLE_REASON,
      };
    }
    return {
      kind: "chart",
      status: "ready",
      config,
      timeRange: block.props.timeRange,
      result,
    };
  } catch (error) {
    logger.warn("Failed to resolve chart block for report export", {
      projectId,
      reportId,
      documentId,
      blockId: block.id,
      error,
    });
    return {
      kind: "chart",
      status: "unavailable",
      reason: CHART_UNAVAILABLE_REASON,
    };
  }
}

async function resolveLiveTableBlock({
  projectId,
  reportId,
  documentId,
  block,
  plan,
  audit,
}: {
  projectId: string;
  reportId: string;
  documentId: string;
  block: LiveTableBlock;
  plan: Plan | null;
  audit: AccessAuditRecorder;
}): Promise<ResolvedReportExportBlock> {
  try {
    const rows = await queryReportTable({
      projectId,
      source: block.props.source,
      columns: block.props.columns,
      plan,
      audit,
    });
    return {
      kind: "liveTable",
      status: "ready",
      columns: block.props.columns.map(({ label }) => label),
      rows,
    };
  } catch (error) {
    logger.warn("Failed to resolve live table block for report export", {
      projectId,
      reportId,
      documentId,
      blockId: block.id,
      error,
    });
    return {
      kind: "liveTable",
      status: "unavailable",
      reason: "Observations unavailable.",
    };
  }
}

async function runBounded<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  if (items.length === 0) return;
  const iterator = items.values();
  const workerCount = Math.min(concurrency, items.length);
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      for (const item of iterator) {
        await worker(item);
      }
    }),
  );
}

async function loadReportRevision({
  db,
  projectId,
  reportId,
  viewerId,
  revision,
}: {
  db: typeof prisma;
  projectId: string;
  reportId: string;
  viewerId: string;
  revision: number | undefined;
}): Promise<{
  title: string;
  version: number;
  editedAt: Date | null;
  layout: ReportLayout;
}> {
  const report = await db.report.findFirst({
    where: {
      id: reportId,
      ...buildReadableReportWhere(projectId, viewerId),
    },
    select: {
      title: true,
      versions: {
        where: revision === undefined ? undefined : { version: revision },
        orderBy: { version: "desc" },
        take: 1,
        select: {
          version: true,
          editedAt: true,
          layout: true,
        },
      },
    },
  });
  const version = report?.versions[0];
  if (!report || !version) throw new LangfuseNotFoundError("Report not found.");

  return {
    title: report.title,
    version: version.version,
    editedAt: version.editedAt,
    layout: ReportLayoutSchema.parse(version.layout),
  };
}

function toExportDocument(doc: RevisionDocument): ReportExportDocument {
  return {
    documentId: doc.documentId,
    title: doc.title,
    properties: doc.properties,
    blocks: Array.isArray(doc.blocks) ? doc.blocks : [],
    resolvedBlocks: {},
  };
}

async function loadSelectedExportDocuments({
  db,
  reportId,
  version,
  layout,
  target,
}: {
  db: typeof prisma;
  reportId: string;
  version: number;
  layout: ReportLayout;
  target: ReportExportTarget;
}): Promise<[ReportExportDocument, ...ReportExportDocument[]]> {
  const rawDocuments = await readRevisionDocuments(
    db,
    reportId,
    version,
    true,
    target.kind === "single" ? target.documentId : undefined,
  );
  const byId = new Map(rawDocuments.map((doc) => [doc.documentId, doc]));
  const visible = visibleDocuments(layout).flatMap((id) => {
    const doc = byId.get(id);
    return doc ? [doc] : [];
  });
  const [firstDoc, ...restDocs] = selectExportDocuments(
    visible,
    layout,
    target,
  );
  return [toExportDocument(firstDoc), ...restDocs.map(toExportDocument)];
}

function collectExportLiveBlockTasks(
  exportDocuments: ReportExportDocument[],
): LiveBlockTask[] {
  const tasks: LiveBlockTask[] = [];
  for (const [documentIndex, doc] of exportDocuments.entries()) {
    for (const block of doc.blocks) {
      collectLiveBlocks(block, 0, documentIndex, tasks);
    }
  }
  return tasks;
}

function partitionRunnableTasks({
  tasks,
  exportDocuments,
  liveAccessEnabled,
  hasMetricsRead,
  hasTracesRead,
}: {
  tasks: LiveBlockTask[];
  exportDocuments: ReportExportDocument[];
  liveAccessEnabled: boolean;
  hasMetricsRead: boolean;
  hasTracesRead: boolean;
}): LiveBlockTask[] {
  // Filter out blocks blocked by v3 mode or missing RBAC before applying the
  // query budget so unexecuted blocks never consume live-query slots.
  const eligibleTasks: LiveBlockTask[] = [];
  for (const task of tasks) {
    const failure = getPreconditionFailure(task.block, {
      liveAccessEnabled,
      hasMetricsRead,
      hasTracesRead,
    });
    if (failure) {
      exportDocuments[task.documentIndex]!.resolvedBlocks[task.block.id] =
        failure;
      continue;
    }
    eligibleTasks.push(task);
  }

  const runnableTasks = eligibleTasks.slice(0, MAX_EXPORT_LIVE_BLOCKS);
  for (const { documentIndex, block } of eligibleTasks.slice(
    MAX_EXPORT_LIVE_BLOCKS,
  )) {
    exportDocuments[documentIndex]!.resolvedBlocks[block.id] =
      getBudgetExceededResult(block);
  }
  return runnableTasks;
}

async function resolveLiveBlocks({
  tasks,
  exportDocuments,
  projectId,
  reportId,
  plan,
}: {
  tasks: LiveBlockTask[];
  exportDocuments: ReportExportDocument[];
  projectId: string;
  reportId: string;
  plan: Plan | null;
}): Promise<{
  queried: boolean;
  refs: AuditLogResourceRef[];
  resultCount: number;
}> {
  const collectedRefs: AuditLogResourceRef[] = [];
  let totalObservationRows = 0;
  let queriedObservations = false;

  const createTableAuditRecorder = (): AccessAuditRecorder => ({
    refs: (refs) => {
      for (const ref of refs) {
        if (namesPossibleId(ref)) collectedRefs.push(ref);
      }
    },
    count: (count) => {
      totalObservationRows += count;
    },
  });

  await runBounded(
    tasks,
    MAX_LIVE_BLOCK_CONCURRENCY,
    async ({ documentIndex, block }) => {
      const targetDoc = exportDocuments[documentIndex]!;
      if (block.schema === "chart@1") {
        targetDoc.resolvedBlocks[block.id] = await resolveChartBlock({
          projectId,
          reportId,
          documentId: targetDoc.documentId,
          block,
          plan,
        });
        return;
      }

      if (block.schema === "table@1") {
        queriedObservations = true;
        targetDoc.resolvedBlocks[block.id] = await resolveLiveTableBlock({
          projectId,
          reportId,
          documentId: targetDoc.documentId,
          block,
          plan,
          audit: createTableAuditRecorder(),
        });
        return;
      }

      assertUnreachable(block);
    },
  );

  return {
    queried: queriedObservations,
    refs: collectedRefs,
    resultCount: totalObservationRows,
  };
}

/**
 * Resolves a report revision's visible documents and live ClickHouse-backed blocks
 * into an export-ready snapshot shared across export formats (Markdown, PDF).
 */
export async function resolveReportExportSnapshot({
  db,
  projectId,
  reportId,
  viewerId,
  revision,
  target,
  plan,
  liveAccessEnabled,
  hasMetricsRead,
  hasTracesRead,
}: {
  db: typeof prisma;
  projectId: string;
  reportId: string;
  viewerId: string;
  revision: number | undefined;
  target: ReportExportTarget;
  plan: Plan | null;
  liveAccessEnabled: boolean;
  hasMetricsRead: boolean;
  hasTracesRead: boolean;
}): Promise<{
  snapshot: ReportExportSnapshot;
  observationAudit: {
    queried: boolean;
    refs: AuditLogResourceRef[];
    resultCount: number;
  };
}> {
  const reportRevision = await loadReportRevision({
    db,
    projectId,
    reportId,
    viewerId,
    revision,
  });
  const exportDocuments = await loadSelectedExportDocuments({
    db,
    reportId,
    version: reportRevision.version,
    layout: reportRevision.layout,
    target,
  });
  const tasks = collectExportLiveBlockTasks(exportDocuments);
  const runnableTasks = partitionRunnableTasks({
    tasks,
    exportDocuments,
    liveAccessEnabled,
    hasMetricsRead,
    hasTracesRead,
  });
  const observationAudit = await resolveLiveBlocks({
    tasks: runnableTasks,
    exportDocuments,
    projectId,
    reportId,
    plan,
  });

  return {
    snapshot: {
      projectId,
      reportId,
      title: reportRevision.title,
      revision: reportRevision.version,
      editedAt: reportRevision.editedAt,
      appOrigin: getReportAppOrigin(),
      basePath: env.NEXT_PUBLIC_BASE_PATH ?? "",
      layout: reportRevision.layout,
      documents: exportDocuments,
    },
    observationAudit,
  };
}
