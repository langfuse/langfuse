import sharp from "sharp";
import { z } from "zod";
import { prisma } from "@langfuse/shared/src/db";
import {
  escapeSlackMrkdwn,
  formatSlackMrkdwn,
  getObservationsV2FromEventsTableForPublicApi,
  logger,
  SlackApiError,
  SlackService,
} from "@langfuse/shared/src/server";
import {
  compileMultiQueryFormula,
  getWidgetQueryView,
  multiQueryConfigSaveSchema,
  singleChart,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { getResultUnit, getViewDeclaration } from "@langfuse/shared/query";
import { executeQuery } from "@langfuse/shared/query/server";
import {
  renderReportChartSvg,
  type ReportChartSvgResult,
  type ReportChartSvgSeries,
  type ReportChartSvgValue,
} from "@langfuse/shared/reports/renderReportChartSvg";
import { renderReportTableSvg } from "@langfuse/shared/reports/renderReportTableSvg";
import {
  HaloAutomationNotificationDestinationResultSchema,
  HaloAutomationNotificationReportBlockRefSchema,
  HaloAutomationSlackDestinationConfigSchema,
  type HaloAutomationNotificationDestinationResult,
  type HaloAutomationNotificationReportBlockRef,
} from "@langfuse/shared/in-app-agent";
import { eventsTableSingleFilterList, isoDateTime } from "@langfuse/shared";
import { env } from "../../env";
import {
  findReportBlockById,
  loadReportDocumentBlocks,
} from "./automationNotificationTool";

const NON_RETRYABLE_SLACK_ERRORS = new Set([
  "channel_not_found",
  "not_in_channel",
  "is_archived",
  "account_inactive",
  "token_revoked",
  "invalid_auth",
  "missing_scope",
]);

const SLACK_SECTION_MAX_CHARS = 2_900;
const QUERY_OPTIONS = { clickhouseSettings: { max_execution_time: 25 } };

const StaticTablePropsSchema = z.object({
  columns: z.array(z.string()).min(1),
  rows: z.array(
    z.object({
      id: z.string(),
      cells: z.array(z.union([z.string(), z.number()])),
    }),
  ),
});

const LiveTablePropsSchema = z.object({
  source: z.object({
    kind: z.literal("query"),
    query: z.object({
      schema: z.literal("observations@1"),
      lookbackHours: z.number().int().min(1).max(336),
      limit: z.number().int().min(1).max(100),
      name: z.string().optional(),
      filters: eventsTableSingleFilterList.optional(),
    }),
  }),
  columns: z
    .array(
      z.object({
        field: z.enum(["id", "traceId", "name", "type", "level", "startTime"]),
        label: z.string(),
      }),
    )
    .min(1),
});

const ChartBlockPropsSchema = z.object({
  config: multiQueryConfigSaveSchema,
  timeRange: z.object({
    fromTimestamp: isoDateTime({ offset: true }),
    toTimestamp: isoDateTime({ offset: true }),
  }),
});

type RenderedReportBlockAttachment = {
  blockId: string;
  title: string;
  filename: string;
  pngBuffer: Buffer | null;
  fallbackMrkdwn: string;
};

function parseFiniteNumber(rawVal: unknown): number | null {
  if (typeof rawVal === "number") {
    return Number.isFinite(rawVal) ? rawVal : null;
  }
  if (typeof rawVal === "string" && rawVal.trim() !== "") {
    const parsed = Number(rawVal);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

async function rasterizeSvgToPng(svg: string): Promise<Buffer> {
  return sharp(Buffer.from(svg, "utf8"), { density: 144 }).png().toBuffer();
}

function splitSlackMrkdwn(
  text: string,
  maxChars = SLACK_SECTION_MAX_CHARS,
): string[] {
  if (text.length <= maxChars) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > maxChars) {
    let splitAt = remaining.lastIndexOf("\n", maxChars);
    if (splitAt < Math.floor(maxChars * 0.5)) {
      splitAt = remaining.lastIndexOf(" ", maxChars);
    }
    if (splitAt <= 0) {
      splitAt = maxChars;
    }
    chunks.push(remaining.slice(0, splitAt).trimEnd());
    remaining = remaining.slice(splitAt).trimStart();
  }
  if (remaining.length > 0) {
    chunks.push(remaining);
  }
  return chunks;
}

function resolveNotificationLink(link: string | null): string | null {
  if (!link || !env.NEXTAUTH_URL) {
    return null;
  }
  const baseUrl = env.NEXTAUTH_URL.replace(/\/+$/, "");
  try {
    const parsedBase = new URL(baseUrl);
    const parsedLink =
      link.startsWith("/") && !link.startsWith("//")
        ? new URL(`${baseUrl}${link}`)
        : new URL(link);
    if (
      (parsedLink.protocol === "https:" || parsedLink.protocol === "http:") &&
      parsedLink.origin === parsedBase.origin
    ) {
      return parsedLink.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function escapeSlackMrkdwnUrl(url: string): string {
  return url
    .replace(/\|/g, "%7C")
    .replace(/</g, "%3C")
    .replace(/>/g, "%3E")
    .replace(/&/g, "&amp;");
}

function buildTableFallbackMrkdwn(
  title: string,
  columns: string[],
  rows: (string | number)[][],
): string {
  const maxRows = 10;
  const shownRows = rows.slice(0, maxRows);
  const headerLine = columns.join(" | ");
  const dividerLine = columns.map(() => "---").join(" | ");
  const bodyLines = shownRows.map((row) =>
    columns.map((_, i) => String(row[i] ?? "")).join(" | "),
  );
  const extra =
    rows.length > maxRows ? `\n... +${rows.length - maxRows} more rows` : "";
  return `*${escapeSlackMrkdwn(title)}*\n\`\`\`\n${[headerLine, dividerLine, ...bodyLines].join("\n")}${extra}\n\`\`\``;
}

function buildChartFallbackMrkdwn(
  title: string,
  result: ReportChartSvgResult,
): string {
  const lines = result.series.slice(0, 8).map((series) => {
    const seriesValues = result.values
      .filter((v) => v.seriesId === series.id && v.value !== null)
      .map((v) => v.value as number);
    const latest = seriesValues.at(-1);
    const formatted =
      latest !== undefined
        ? Number(latest.toFixed(2)).toLocaleString("en-US")
        : "—";
    return `• ${escapeSlackMrkdwn(series.label)}: ${formatted}`;
  });
  return `*${escapeSlackMrkdwn(title)}*\n${lines.length > 0 ? lines.join("\n") : "_No data available_"}`;
}

async function resolveChartBlock(params: {
  projectId: string;
  blockId: string;
  title: string;
  props: unknown;
}): Promise<RenderedReportBlockAttachment> {
  const parsedProps = ChartBlockPropsSchema.safeParse(params.props);
  if (!parsedProps.success) {
    return {
      blockId: params.blockId,
      title: params.title,
      filename: `${params.blockId}.png`,
      pngBuffer: null,
      fallbackMrkdwn: `*${escapeSlackMrkdwn(params.title)}*\n_Chart configuration unavailable._`,
    };
  }

  const tab: MultiQueryTab = singleChart(parsedProps.data.config);
  const { fromTimestamp, toTimestamp } = parsedProps.data.timeRange;
  const chartTitle = params.title || tab.label || "Chart";

  const series: ReportChartSvgSeries[] = [];
  const values: ReportChartSvgValue[] = [];
  const bucketTimeSet = new Set<string>();

  const queryResults = await Promise.all(
    tab.queries.map(async (querySpec) => {
      const rows = await executeQuery(
        params.projectId,
        {
          view: getWidgetQueryView(querySpec.view),
          dimensions: querySpec.dimensions,
          metrics: querySpec.metrics.map((metric) => ({
            measure: metric.measure,
            aggregation: metric.aggregation,
          })),
          filters: querySpec.filters ?? [],
          timeDimension:
            tab.display.chartType === "LINE_TIME_SERIES" ||
            tab.display.chartType === "AREA_TIME_SERIES" ||
            tab.display.chartType === "BAR_TIME_SERIES"
              ? { granularity: "auto" }
              : null,
          fromTimestamp,
          toTimestamp,
          orderBy: querySpec.orderBy ?? null,
        },
        "v2",
        true,
        QUERY_OPTIONS,
      );
      return { querySpec, rows };
    }),
  );

  type RawMetricValue = {
    queryId: string;
    metricId: string;
    dimensions: Record<string, string | null>;
    time: string | null;
    value: number | null;
    unit?: string;
    queryLabel: string;
  };

  const allSeries: Array<ReportChartSvgSeries & { ref: string }> = [];
  const allValues: Array<ReportChartSvgValue & { ref: string }> = [];
  const formulaInputs: RawMetricValue[] = [];
  const metricUnits = new Map<string, string | undefined>();
  const hiddenRefs = new Set<string>();

  let colorIndex = 0;
  for (const { querySpec, rows } of queryResults) {
    const view = getWidgetQueryView(querySpec.view);
    const declaration = getViewDeclaration(view, "v2");

    for (const metric of querySpec.metrics) {
      const ref = `${querySpec.id}.${metric.id}`;
      if (querySpec.hidden || metric.hidden) {
        hiddenRefs.add(ref);
      }
      const bucketUnit = getResultUnit(
        view,
        metric.measure,
        metric.aggregation,
        "v2",
      );
      const unit = metric.aggregation === "histogram" ? "integer" : bucketUnit;
      metricUnits.set(ref, unit);

      const metricKey = `${metric.aggregation}_${metric.measure}`;
      const baseLabel =
        metric.label ??
        (metric.measure === "count" && metric.aggregation === "count"
          ? "Count"
          : `${metric.aggregation} ${metric.measure}`);

      if (querySpec.dimensions.length === 0) {
        const seriesId = `${querySpec.id}.${metric.id}`;
        const slot = (colorIndex % 8) + 1;
        colorIndex += 1;
        allSeries.push({
          ref,
          id: seriesId,
          label: querySpec.label
            ? `${querySpec.label} · ${baseLabel}`
            : baseLabel,
          unit,
          color: `hsl(var(--chart-${slot}))`,
          fillColor: `hsl(var(--chart-fill-${slot}))`,
        });

        for (const row of rows) {
          const rawVal = row[metricKey] ?? row[metric.measure];
          const timeVal =
            typeof row.time_dimension === "string" ? row.time_dimension : null;
          if (timeVal) {
            bucketTimeSet.add(timeVal);
          }

          if (metric.aggregation === "histogram" && Array.isArray(rawVal)) {
            for (const bin of rawVal) {
              if (!Array.isArray(bin) || bin.length < 3) {
                continue;
              }
              const lower = parseFiniteNumber(bin[0]);
              const upper = parseFiniteNumber(bin[1]);
              const count = parseFiniteNumber(bin[2]);
              if (lower === null || upper === null) {
                continue;
              }
              allValues.push({
                ref,
                seriesId,
                queryId: querySpec.id,
                queryLabel: querySpec.label ?? querySpec.id,
                time: timeVal,
                value: count,
                bin: `${lower} – ${upper}`,
              });
            }
            continue;
          }

          const numericVal = parseFiniteNumber(rawVal);
          allValues.push({
            ref,
            seriesId,
            queryId: querySpec.id,
            queryLabel: querySpec.label ?? querySpec.id,
            time: timeVal,
            value: numericVal,
          });
          formulaInputs.push({
            queryId: querySpec.id,
            metricId: metric.id,
            dimensions: {},
            time: timeVal,
            value: numericVal,
            unit,
            queryLabel: querySpec.label ?? querySpec.id,
          });
        }
      } else {
        const grouped = new Map<
          string,
          {
            dimensions: Record<string, string | null>;
            rows: Record<string, unknown>[];
          }
        >();
        for (const row of rows) {
          const dimensions: Record<string, string | null> = Object.fromEntries(
            querySpec.dimensions.map((dim) => {
              const alias =
                declaration.dimensions[dim.field]?.alias ?? dim.field;
              const rawDim = row[alias] ?? row[dim.field];
              return [
                dim.field,
                rawDim === null || rawDim === undefined || rawDim === ""
                  ? null
                  : String(rawDim),
              ];
            }),
          );
          const dimLabel = Object.values(dimensions)
            .map((val) => val ?? "Unknown")
            .join(" · ");
          const entry = grouped.get(dimLabel) ?? { dimensions, rows: [] };
          entry.rows.push(row);
          grouped.set(dimLabel, entry);
        }

        for (const [
          dimLabel,
          { dimensions, rows: dimRows },
        ] of grouped.entries()) {
          const seriesId = `${querySpec.id}.${metric.id}:${JSON.stringify(dimensions)}`;
          const slot = (colorIndex % 8) + 1;
          colorIndex += 1;
          allSeries.push({
            ref,
            id: seriesId,
            label: dimLabel,
            unit,
            color: `hsl(var(--chart-${slot}))`,
            fillColor: `hsl(var(--chart-fill-${slot}))`,
          });

          for (const row of dimRows) {
            const rawVal = row[metricKey] ?? row[metric.measure];
            const timeVal =
              typeof row.time_dimension === "string"
                ? row.time_dimension
                : null;
            if (timeVal) {
              bucketTimeSet.add(timeVal);
            }
            const numericVal = parseFiniteNumber(rawVal);
            allValues.push({
              ref,
              seriesId,
              queryId: querySpec.id,
              queryLabel: dimLabel,
              time: timeVal,
              value: numericVal,
            });
            formulaInputs.push({
              queryId: querySpec.id,
              metricId: metric.id,
              dimensions,
              time: timeVal,
              value: numericVal,
              unit,
              queryLabel: dimLabel,
            });
          }
        }
      }
    }
  }

  for (const s of allSeries) {
    if (!hiddenRefs.has(s.ref)) {
      const { ref: _ref, ...rest } = s;
      series.push(rest);
    }
  }
  for (const v of allValues) {
    if (!hiddenRefs.has(v.ref)) {
      const { ref: _ref, ...rest } = v;
      values.push(rest);
    }
  }

  for (const formula of tab.formulas ?? []) {
    if (formula.hidden) {
      continue;
    }
    try {
      const compiled = compileMultiQueryFormula(formula.expression);
      const wanted = new Set(compiled.references);
      const cells = new Map<
        string,
        {
          sample: RawMetricValue;
          inputs: Map<string, { value: number | null; unit?: string }>;
        }
      >();
      for (const row of formulaInputs) {
        const ref = `${row.queryId}.${row.metricId}`;
        if (!wanted.has(ref)) {
          continue;
        }
        const dims = Object.entries(row.dimensions).sort(([a], [b]) =>
          a.localeCompare(b),
        );
        const key = JSON.stringify([row.time, dims]);
        const cell = cells.get(key) ?? { sample: row, inputs: new Map() };
        cell.inputs.set(ref, { value: row.value, unit: row.unit });
        cells.set(key, cell);
      }

      const addedSeries = new Set<string>();
      const formulaLabel = formula.label.trim() || formula.expression;
      for (const { sample, inputs } of cells.values()) {
        for (const ref of wanted) {
          if (!inputs.has(ref)) {
            inputs.set(ref, { value: null, unit: metricUnits.get(ref) });
          }
        }
        const evaluated = compiled.evaluate(inputs);
        const group = Object.entries(sample.dimensions).sort(([a], [b]) =>
          a.localeCompare(b),
        );
        const seriesId = `formula:${formula.id}${group.length > 0 ? `:${JSON.stringify(group)}` : ""}`;
        const dimLabel = group.map(([, val]) => val ?? "Unknown").join(" · ");
        const unit = formula.format === "percent" ? "percent" : evaluated.unit;
        if (!addedSeries.has(seriesId)) {
          const slot = (colorIndex % 8) + 1;
          colorIndex += 1;
          series.push({
            id: seriesId,
            label: dimLabel ? `${formulaLabel} · ${dimLabel}` : formulaLabel,
            unit,
            color: `hsl(var(--chart-${slot}))`,
            fillColor: `hsl(var(--chart-fill-${slot}))`,
          });
          addedSeries.add(seriesId);
        }
        const value =
          formula.format === "percent" && evaluated.value !== null
            ? evaluated.value * 100
            : evaluated.value;
        values.push({
          seriesId,
          queryId: formula.id,
          queryLabel: dimLabel || formulaLabel,
          time: sample.time,
          value,
        });
      }
    } catch (formulaError) {
      logger.warn("Skipping chart formula during notification render", {
        error: formulaError,
        blockId: params.blockId,
        formulaId: formula.id,
      });
    }
  }

  const result: ReportChartSvgResult = {
    series,
    values,
    bucketTimes: [...bucketTimeSet].sort(),
  };

  const svg = renderReportChartSvg({
    title: chartTitle,
    config: tab,
    timeRange: parsedProps.data.timeRange,
    result,
  });

  const pngBuffer = svg ? await rasterizeSvgToPng(svg) : null;

  return {
    blockId: params.blockId,
    title: chartTitle,
    filename: `${params.blockId}.png`,
    pngBuffer,
    fallbackMrkdwn: buildChartFallbackMrkdwn(chartTitle, result),
  };
}

async function resolveTableBlock(params: {
  projectId: string;
  blockId: string;
  title: string;
  props: unknown;
}): Promise<RenderedReportBlockAttachment> {
  const staticParsed = StaticTablePropsSchema.safeParse(params.props);
  if (staticParsed.success) {
    const columns = staticParsed.data.columns;
    const rows = staticParsed.data.rows.map((r) => r.cells);
    const svg = renderReportTableSvg({
      title: params.title,
      columns,
      rows,
    });
    const pngBuffer = svg ? await rasterizeSvgToPng(svg) : null;
    return {
      blockId: params.blockId,
      title: params.title,
      filename: `${params.blockId}.png`,
      pngBuffer,
      fallbackMrkdwn: buildTableFallbackMrkdwn(params.title, columns, rows),
    };
  }

  const liveParsed = LiveTablePropsSchema.safeParse(params.props);
  if (liveParsed.success) {
    const { query } = liveParsed.data.source;
    const now = new Date();
    const from = new Date(now.getTime() - query.lookbackHours * 3_600_000);
    const rows = await getObservationsV2FromEventsTableForPublicApi(
      {
        projectId: params.projectId,
        page: 0,
        limit: query.limit,
        name: query.name,
        advancedFilters: [
          ...(query.filters ?? []),
          {
            column: "startTime",
            type: "datetime",
            operator: ">=",
            value: from,
          },
          {
            column: "startTime",
            type: "datetime",
            operator: "<",
            value: now,
          },
        ],
        fields: ["core", "basic"],
      },
      QUERY_OPTIONS,
    );
    const columns = liveParsed.data.columns.map((c) => c.label);
    const tableRows = rows.slice(0, query.limit).map((row) =>
      liveParsed.data.columns.map(({ field }) => {
        const value = row[field];
        return value instanceof Date
          ? value.toISOString()
          : String(value ?? "");
      }),
    );
    const svg = renderReportTableSvg({
      title: params.title,
      subtitle: `Last ${query.lookbackHours}h`,
      columns,
      rows: tableRows,
    });
    const pngBuffer = svg ? await rasterizeSvgToPng(svg) : null;
    return {
      blockId: params.blockId,
      title: params.title,
      filename: `${params.blockId}.png`,
      pngBuffer,
      fallbackMrkdwn: buildTableFallbackMrkdwn(
        params.title,
        columns,
        tableRows,
      ),
    };
  }

  return {
    blockId: params.blockId,
    title: params.title,
    filename: `${params.blockId}.png`,
    pngBuffer: null,
    fallbackMrkdwn: `*${escapeSlackMrkdwn(params.title)}*\n_Table configuration unavailable._`,
  };
}

async function resolveReportBlockAttachments(params: {
  projectId: string;
  ownerUserId: string | null;
  refs: HaloAutomationNotificationReportBlockRef[];
}): Promise<RenderedReportBlockAttachment[]> {
  if (!params.ownerUserId || params.refs.length === 0) return [];
  const attachments: RenderedReportBlockAttachment[] = [];

  for (const ref of params.refs) {
    try {
      const report = await prisma.report.findFirst({
        where: {
          id: ref.reportId,
          projectId: params.projectId,
          ownerId: params.ownerUserId,
        },
        select: {
          id: true,
          title: true,
          versions: {
            orderBy: { version: "desc" },
            take: 1,
            select: { version: true },
          },
        },
      });
      if (!report) continue;

      const revision = ref.revision ?? report.versions[0]?.version;
      if (!revision) continue;

      const document = await loadReportDocumentBlocks({
        reportId: report.id,
        revision,
        documentId: ref.documentId ?? "main",
      });
      if (!document) continue;

      const block = findReportBlockById(document.blocks, ref.blockId);
      if (!block) continue;

      const title = ref.caption ?? document.title ?? report.title;
      if (block.schema === "chart@1") {
        attachments.push(
          await resolveChartBlock({
            projectId: params.projectId,
            blockId: ref.blockId,
            title,
            props: block.props,
          }),
        );
      } else if (block.schema === "table@1") {
        attachments.push(
          await resolveTableBlock({
            projectId: params.projectId,
            blockId: ref.blockId,
            title,
            props: block.props,
          }),
        );
      }
    } catch (error) {
      logger.warn(
        "Failed to resolve report block for automation notification",
        {
          error,
          projectId: params.projectId,
          reportId: ref.reportId,
          blockId: ref.blockId,
        },
      );
    }
  }

  return attachments;
}

function buildSlackMessageBlocks(params: {
  title: string;
  bodyChunks: string[];
  resolvedLink: string | null;
  automationName: string;
}): Record<string, unknown>[] {
  const blocks: Record<string, unknown>[] = [
    {
      type: "header",
      text: {
        type: "plain_text",
        text: params.title.slice(0, 150),
        emoji: true,
      },
    },
    ...params.bodyChunks.map((chunk) => ({
      type: "section",
      text: {
        type: "mrkdwn",
        text: chunk,
      },
    })),
  ];

  // Use a mrkdwn link instead of a Slack button to stay compliant with Slack
  // Marketplace user-interaction guidelines.
  if (params.resolvedLink) {
    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text: `<${escapeSlackMrkdwnUrl(params.resolvedLink)}|Open in Langfuse>`,
      },
    });
  }

  blocks.push({
    type: "context",
    elements: [
      {
        type: "mrkdwn",
        text: `Halo automation · *${escapeSlackMrkdwn(params.automationName)}*`,
      },
    ],
  });

  return blocks;
}

async function uploadAttachmentsWithFallback(params: {
  slackService: SlackService;
  client: Awaited<ReturnType<SlackService["getWebClientForProject"]>>;
  projectId: string;
  automationRunId: string;
  notificationId: string;
  notificationTitle: string;
  destinationId: string;
  channelId: string;
  sentChannel: string;
  sentMessageTs: string;
  attachments: RenderedReportBlockAttachment[];
  uploadedBlockIds: Set<string>;
  resultsByDestination: Map<
    string,
    HaloAutomationNotificationDestinationResult
  >;
}): Promise<{ usedFallback: boolean }> {
  let missingScope = false;
  const fallbackBlocks: string[] = [];

  for (const attachment of params.attachments) {
    if (params.uploadedBlockIds.has(attachment.blockId)) {
      continue;
    }
    if (!missingScope && attachment.pngBuffer) {
      let uploadSucceeded = false;
      try {
        await params.slackService.uploadFile({
          client: params.client,
          channelId: params.channelId,
          file: attachment.pngBuffer,
          filename: attachment.filename,
          title: attachment.title,
        });
        uploadSucceeded = true;
      } catch (uploadError) {
        if (
          uploadError instanceof SlackApiError &&
          uploadError.slackErrorCode === "missing_scope"
        ) {
          missingScope = true;
          logger.warn(
            "Slack workspace missing files:write scope; falling back to text/table blocks",
            {
              projectId: params.projectId,
              channelId: params.channelId,
              automationRunId: params.automationRunId,
            },
          );
        } else {
          logger.warn(
            "Failed to upload report block PNG to Slack; falling back to text/table block",
            {
              error: uploadError,
              projectId: params.projectId,
              channelId: params.channelId,
              blockId: attachment.blockId,
            },
          );
        }
      }

      if (uploadSucceeded) {
        params.uploadedBlockIds.add(attachment.blockId);
        params.resultsByDestination.set(params.destinationId, {
          destinationId: params.destinationId,
          type: "SLACK",
          status: "PENDING",
          channelId: params.sentChannel,
          messageTs: params.sentMessageTs,
          uploadedBlockIds: [...params.uploadedBlockIds],
        });
        await prisma.haloAutomationRunNotification.update({
          where: { id: params.notificationId },
          data: {
            deliveryResults: [...params.resultsByDestination.values()],
          },
        });
        continue;
      }
    }
    fallbackBlocks.push(attachment.fallbackMrkdwn);
  }

  if (fallbackBlocks.length === 0) {
    return { usedFallback: false };
  }

  const fallbackSlackBlocks: Record<string, unknown>[] = fallbackBlocks.flatMap(
    (fb) =>
      splitSlackMrkdwn(fb).map((chunk) => ({
        type: "section",
        text: {
          type: "mrkdwn",
          text: chunk,
        },
      })),
  );
  if (missingScope) {
    fallbackSlackBlocks.push({
      type: "context",
      elements: [
        {
          type: "mrkdwn",
          text: "Reconnect Slack in project settings to enable chart and table image attachments.",
        },
      ],
    });
  }
  await params.slackService.sendMessage({
    client: params.client,
    channelId: params.channelId,
    blocks: fallbackSlackBlocks,
    text: `${params.notificationTitle} — report blocks`,
  });

  return { usedFallback: true };
}

async function deliverToSlackDestination(params: {
  projectId: string;
  automationRunId: string;
  notificationId: string;
  notificationTitle: string;
  blocks: Record<string, unknown>[];
  attachments: RenderedReportBlockAttachment[];
  destination: { id: string; config: unknown };
  prior: HaloAutomationNotificationDestinationResult | undefined;
  resultsByDestination: Map<
    string,
    HaloAutomationNotificationDestinationResult
  >;
}): Promise<{ retryableError: Error | null }> {
  const configParsed = HaloAutomationSlackDestinationConfigSchema.safeParse(
    params.destination.config,
  );
  if (!configParsed.success) {
    params.resultsByDestination.set(params.destination.id, {
      destinationId: params.destination.id,
      type: "SLACK",
      status: "FAILED",
      error: "Invalid Slack destination configuration.",
    });
    return { retryableError: null };
  }

  const { channelId } = configParsed.data;
  try {
    const slackService = SlackService.getInstance();
    const client = await slackService.getWebClientForProject(params.projectId);

    const uploadedBlockIds = new Set(params.prior?.uploadedBlockIds ?? []);
    let sentChannel = params.prior?.channelId ?? channelId;
    let sentMessageTs = params.prior?.messageTs;

    if (!sentMessageTs) {
      const sent = await slackService.sendMessage({
        client,
        channelId,
        blocks: params.blocks,
        text: params.notificationTitle,
      });
      sentChannel = sent.channel;
      sentMessageTs = sent.messageTs;

      // Persist immediately so a retry after an attachment/fallback failure
      // never duplicates the main Slack message.
      params.resultsByDestination.set(params.destination.id, {
        destinationId: params.destination.id,
        type: "SLACK",
        status: "PENDING",
        channelId: sentChannel,
        messageTs: sentMessageTs,
        uploadedBlockIds: [...uploadedBlockIds],
      });
      await prisma.haloAutomationRunNotification.update({
        where: { id: params.notificationId },
        data: {
          deliveryResults: [...params.resultsByDestination.values()],
        },
      });
    }

    const { usedFallback } = await uploadAttachmentsWithFallback({
      slackService,
      client,
      projectId: params.projectId,
      automationRunId: params.automationRunId,
      notificationId: params.notificationId,
      notificationTitle: params.notificationTitle,
      destinationId: params.destination.id,
      channelId,
      sentChannel,
      sentMessageTs,
      attachments: params.attachments,
      uploadedBlockIds,
      resultsByDestination: params.resultsByDestination,
    });

    params.resultsByDestination.set(params.destination.id, {
      destinationId: params.destination.id,
      type: "SLACK",
      status: "DELIVERED",
      channelId: sentChannel,
      messageTs: sentMessageTs,
      ...(uploadedBlockIds.size > 0
        ? { uploadedBlockIds: [...uploadedBlockIds] }
        : {}),
      ...(usedFallback ? { imageFallback: true } : {}),
      deliveredAt: new Date().toISOString(),
    });
    return { retryableError: null };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Failed to deliver to Slack";
    const isNonRetryable =
      (error instanceof SlackApiError &&
        error.slackErrorCode !== undefined &&
        NON_RETRYABLE_SLACK_ERRORS.has(error.slackErrorCode)) ||
      message.includes("Slack integration not found");

    const existingProgress = params.resultsByDestination.get(
      params.destination.id,
    );
    params.resultsByDestination.set(params.destination.id, {
      destinationId: params.destination.id,
      type: "SLACK",
      status: "FAILED",
      channelId: existingProgress?.channelId ?? channelId,
      ...(existingProgress?.messageTs
        ? { messageTs: existingProgress.messageTs }
        : {}),
      ...(existingProgress?.uploadedBlockIds &&
      existingProgress.uploadedBlockIds.length > 0
        ? { uploadedBlockIds: existingProgress.uploadedBlockIds }
        : {}),
      error: message,
    });

    if (isNonRetryable) {
      return { retryableError: null };
    }
    return {
      retryableError: error instanceof Error ? error : new Error(String(error)),
    };
  }
}

async function persistDeliveryOutcome(params: {
  notificationId: string;
  enabledDestinations: Array<{ id: string }>;
  resultsByDestination: Map<
    string,
    HaloAutomationNotificationDestinationResult
  >;
  lastRetryableError: Error | null;
  isFinalAttempt: boolean;
}): Promise<void> {
  const allResults = [...params.resultsByDestination.values()];
  const allDelivered = params.enabledDestinations.every(
    (d) => params.resultsByDestination.get(d.id)?.status === "DELIVERED",
  );

  if (allDelivered) {
    await prisma.haloAutomationRunNotification.update({
      where: { id: params.notificationId },
      data: {
        status: "DELIVERED",
        deliveredAt: new Date(),
        deliveryResults: allResults,
      },
    });
    return;
  }

  if (params.lastRetryableError && !params.isFinalAttempt) {
    await prisma.haloAutomationRunNotification.update({
      where: { id: params.notificationId },
      data: {
        status: "PENDING",
        deliveryResults: allResults,
      },
    });
    throw params.lastRetryableError;
  }

  await prisma.haloAutomationRunNotification.update({
    where: { id: params.notificationId },
    data: {
      status: "FAILED",
      deliveryResults: allResults,
    },
  });
}

export async function deliverAutomationNotification(params: {
  projectId: string;
  automationRunId: string;
  isFinalAttempt?: boolean;
}): Promise<void> {
  const notification = await prisma.haloAutomationRunNotification.findUnique({
    where: { automationRunId: params.automationRunId },
    include: {
      automationRun: {
        select: {
          id: true,
          status: true,
          automation: {
            select: {
              id: true,
              name: true,
              projectId: true,
              deletedAt: true,
              createdByUserId: true,
              notificationDestinations: {
                where: { enabled: true },
                orderBy: { createdAt: "asc" },
              },
            },
          },
        },
      },
    },
  });

  if (!notification || notification.status === "DELIVERED") {
    return;
  }

  const { automationRun } = notification;
  const { automation } = automationRun;

  if (automation.projectId !== params.projectId) {
    return;
  }

  if (automation.deletedAt || automationRun.status !== "SUCCEEDED") {
    logger.info(
      "Marking automation notification FAILED because run did not succeed or automation was deleted",
      {
        projectId: params.projectId,
        automationRunId: params.automationRunId,
        runStatus: automationRun.status,
        deleted: Boolean(automation.deletedAt),
      },
    );
    await prisma.haloAutomationRunNotification.update({
      where: { id: notification.id },
      data: {
        status: "FAILED",
        deliveryResults: [],
      },
    });
    return;
  }

  const enabledDestinations = automation.notificationDestinations;
  if (enabledDestinations.length === 0) {
    logger.warn(
      "Marking Halo automation notification FAILED because no enabled destinations remain",
      {
        projectId: params.projectId,
        automationRunId: params.automationRunId,
      },
    );
    await prisma.haloAutomationRunNotification.update({
      where: { id: notification.id },
      data: {
        status: "FAILED",
        deliveryResults: [],
      },
    });
    return;
  }

  const existingResultsParsed = z
    .array(HaloAutomationNotificationDestinationResultSchema)
    .safeParse(notification.deliveryResults ?? []);
  const resultsByDestination = new Map<
    string,
    HaloAutomationNotificationDestinationResult
  >(
    (existingResultsParsed.success ? existingResultsParsed.data : []).map(
      (r) => [r.destinationId, r],
    ),
  );

  const refsParsed = z
    .array(HaloAutomationNotificationReportBlockRefSchema)
    .safeParse(notification.reportBlocks ?? []);
  const attachments = await resolveReportBlockAttachments({
    projectId: params.projectId,
    ownerUserId: automation.createdByUserId,
    refs: refsParsed.success ? refsParsed.data : [],
  });

  const mrkdwnBody = formatSlackMrkdwn(notification.text);
  const blocks = buildSlackMessageBlocks({
    title: notification.title,
    bodyChunks: splitSlackMrkdwn(mrkdwnBody || notification.text),
    resolvedLink: resolveNotificationLink(notification.link),
    automationName: automation.name,
  });

  let lastRetryableError: Error | null = null;
  for (const destination of enabledDestinations) {
    const prior = resultsByDestination.get(destination.id);
    if (prior?.status === "DELIVERED") {
      continue;
    }
    if (destination.type === "SLACK") {
      const { retryableError } = await deliverToSlackDestination({
        projectId: params.projectId,
        automationRunId: params.automationRunId,
        notificationId: notification.id,
        notificationTitle: notification.title,
        blocks,
        attachments,
        destination,
        prior,
        resultsByDestination,
      });
      if (retryableError) {
        lastRetryableError = retryableError;
      }
    }
  }

  await persistDeliveryOutcome({
    notificationId: notification.id,
    enabledDestinations,
    resultsByDestination,
    lastRetryableError,
    isFinalAttempt: Boolean(params.isFinalAttempt),
  });
}
