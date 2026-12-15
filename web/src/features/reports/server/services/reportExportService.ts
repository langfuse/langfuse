import {
  type AuditLogResourceRef,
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
import { type ReportExportSnapshot } from "../../fns/buildReportMarkdownExport";
import { planReportChart } from "../../fns/planReportChart";
import { type ReportExportDocument } from "../../fns/serializeReportDocumentToMarkdown";
import { visibleDocuments } from "../../fns/visibleDocuments";
import {
  MAX_REPORT_NESTING,
  type ReportBlock,
  ReportLayoutSchema,
  StoredReportBlockSchema,
} from "../../schema";
import { queryReportChart, queryReportTable } from "./reportBlockService";
import { readRevisionDocuments } from "./reportDocuments";

const MAX_LIVE_BLOCK_CONCURRENCY = 4;
const MAX_EXPORT_LIVE_BLOCKS = 50;

type LiveBlockTask = {
  documentIndex: number;
  block:
    | Extract<ReportBlock, { schema: "chart@1" }>
    | Extract<ReportBlock, { schema: "table@1" }>;
};

export type ReportObservationAuditSummary = {
  queried: boolean;
  refs: AuditLogResourceRef[];
  resultCount: number;
};

export type ResolveReportExportSnapshotParams = {
  db: typeof prisma;
  projectId: string;
  reportId: string;
  ownerId: string;
  revision: number | undefined;
  documentId: string | undefined;
  scope: "all" | "single";
  plan: Plan | null;
  liveAccessEnabled: boolean;
  hasMetricsRead: boolean;
  hasTracesRead: boolean;
};

function collectLiveBlocks(
  value: unknown,
  depth: number,
  documentIndex: number,
  tasks: LiveBlockTask[],
): void {
  if (depth > MAX_REPORT_NESTING) return;
  if (
    typeof value === "object" &&
    value !== null &&
    "schema" in value &&
    value.schema === "row@1" &&
    "props" in value &&
    typeof value.props === "object" &&
    value.props !== null &&
    "children" in value.props &&
    Array.isArray(value.props.children)
  ) {
    for (const child of value.props.children) {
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
  if (parsed.data.schema === "table@1" && "source" in parsed.data.props) {
    tasks.push({ documentIndex, block: parsed.data });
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

/**
 * Resolves a report revision's visible documents and live ClickHouse-backed blocks
 * into an export-ready snapshot shared across export formats (Markdown, PDF).
 */
export async function resolveReportExportSnapshot({
  db,
  projectId,
  reportId,
  ownerId,
  revision,
  documentId,
  scope,
  plan,
  liveAccessEnabled,
  hasMetricsRead,
  hasTracesRead,
}: ResolveReportExportSnapshotParams): Promise<{
  snapshot: ReportExportSnapshot;
  observationAudit: ReportObservationAuditSummary;
}> {
  const report = await db.report.findFirst({
    where: {
      id: reportId,
      projectId,
      ownerId,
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

  const layout = ReportLayoutSchema.parse(version.layout);
  const rawDocuments = await readRevisionDocuments(
    db,
    reportId,
    version.version,
    true,
    scope === "single" ? documentId : undefined,
  );
  const byId = new Map(rawDocuments.map((doc) => [doc.documentId, doc]));
  const visible = visibleDocuments(layout).flatMap((id) => {
    const doc = byId.get(id);
    return doc ? [doc] : [];
  });

  const selectedDocuments = (() => {
    if (scope === "single") {
      if (documentId !== undefined) {
        const match = visible.find((doc) => doc.documentId === documentId);
        if (!match)
          throw new LangfuseNotFoundError("Report document not found.");
        return [match];
      }
      if (visible[0]) return [visible[0]];
      if (layout.kind !== "inbox") {
        throw new LangfuseNotFoundError("Report document not found.");
      }
      return [];
    }
    if (visible.length === 0 && layout.kind !== "inbox") {
      throw new LangfuseNotFoundError("Report document not found.");
    }
    return visible;
  })();

  const exportDocuments: ReportExportDocument[] = selectedDocuments.map(
    (doc) => ({
      documentId: doc.documentId,
      title: doc.title,
      properties: doc.properties,
      blocks: Array.isArray(doc.blocks) ? doc.blocks : [],
      resolvedBlocks: {},
    }),
  );

  const tasks: LiveBlockTask[] = [];
  for (const [documentIndex, doc] of exportDocuments.entries()) {
    for (const block of doc.blocks) {
      collectLiveBlocks(block, 0, documentIndex, tasks);
    }
  }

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

  const runnableTasks = tasks.slice(0, MAX_EXPORT_LIVE_BLOCKS);
  for (const { documentIndex, block } of tasks.slice(MAX_EXPORT_LIVE_BLOCKS)) {
    const target = exportDocuments[documentIndex]!;
    if (block.schema === "chart@1") {
      target.resolvedBlocks[block.id] = {
        kind: "chart",
        status: "unavailable",
        reason: "Chart unavailable (export live-block limit reached).",
      };
    } else {
      target.resolvedBlocks[block.id] = {
        kind: "liveTable",
        status: "unavailable",
        reason: "Observations unavailable (export live-block limit reached).",
      };
    }
  }

  await runBounded(
    runnableTasks,
    MAX_LIVE_BLOCK_CONCURRENCY,
    async ({ documentIndex, block }) => {
      const target = exportDocuments[documentIndex]!;
      if (block.schema === "chart@1") {
        if (!liveAccessEnabled) {
          target.resolvedBlocks[block.id] = {
            kind: "chart",
            status: "unavailable",
            reason: "Chart unavailable (requires v4 events mode).",
          };
          return;
        }
        if (!hasMetricsRead) {
          target.resolvedBlocks[block.id] = {
            kind: "chart",
            status: "unavailable",
            reason: "Chart unavailable (missing metrics:read permission).",
          };
          return;
        }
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
            target.resolvedBlocks[block.id] = {
              kind: "chart",
              status: "unavailable",
              reason: "Chart unavailable.",
            };
            return;
          }
          target.resolvedBlocks[block.id] = {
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
            documentId: target.documentId,
            blockId: block.id,
            error,
          });
          target.resolvedBlocks[block.id] = {
            kind: "chart",
            status: "unavailable",
            reason: "Chart unavailable.",
          };
        }
        return;
      }

      if ("source" in block.props) {
        if (!liveAccessEnabled) {
          target.resolvedBlocks[block.id] = {
            kind: "liveTable",
            status: "unavailable",
            reason: "Observations unavailable (requires v4 events mode).",
          };
          return;
        }
        if (!hasTracesRead) {
          target.resolvedBlocks[block.id] = {
            kind: "liveTable",
            status: "unavailable",
            reason:
              "Observations unavailable (missing traces:read permission).",
          };
          return;
        }
        queriedObservations = true;
        try {
          const rows = await queryReportTable({
            projectId,
            source: block.props.source,
            columns: block.props.columns,
            plan,
            audit: createTableAuditRecorder(),
          });
          target.resolvedBlocks[block.id] = {
            kind: "liveTable",
            status: "ready",
            columns: block.props.columns.map(({ label }) => label),
            rows,
          };
        } catch (error) {
          logger.warn("Failed to resolve live table block for report export", {
            projectId,
            reportId,
            documentId: target.documentId,
            blockId: block.id,
            error,
          });
          target.resolvedBlocks[block.id] = {
            kind: "liveTable",
            status: "unavailable",
            reason: "Observations unavailable.",
          };
        }
      }
    },
  );

  return {
    snapshot: {
      reportId,
      title: report.title,
      revision: version.version,
      editedAt: version.editedAt,
      layout,
      documents: exportDocuments,
    },
    observationAudit: {
      queried: queriedObservations,
      refs: collectedRefs,
      resultCount: totalObservationRows,
    },
  };
}
