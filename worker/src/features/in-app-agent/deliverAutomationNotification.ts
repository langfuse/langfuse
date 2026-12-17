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
  getWidgetQueryView,
  multiQueryConfigSaveSchema,
  singleChart,
  type MultiQueryTab,
} from "@langfuse/shared/dashboards";
import { executeQuery } from "@langfuse/shared/query/server";
import {
  renderReportChartSvg,
  renderReportTableSvg,
  type ReportChartSvgResult,
  type ReportChartSvgSeries,
  type ReportChartSvgValue,
} from "@langfuse/shared/reports";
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

export type RenderedReportBlockAttachment = {
  blockId: string;
  title: string;
  filename: string;
  pngBuffer: Buffer | null;
  fallbackMrkdwn: string;
};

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
  if (!link) return null;
  if (link.startsWith("http://") || link.startsWith("https://")) {
    return link;
  }
  if (link.startsWith("/") && !link.startsWith("//") && env.NEXTAUTH_URL) {
    return `${env.NEXTAUTH_URL.replace(/\/+$/, "")}${link}`;
  }
  return null;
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

  let colorIndex = 0;
  for (const { querySpec, rows } of queryResults) {
    if (querySpec.hidden) continue;
    for (const metric of querySpec.metrics) {
      if (metric.hidden) continue;
      const metricKey = `${metric.aggregation}_${metric.measure}`;
      const baseLabel =
        metric.label ??
        (metric.measure === "count" && metric.aggregation === "count"
          ? "Count"
          : `${metric.aggregation} ${metric.measure}`);

      if (querySpec.dimensions.length === 0) {
        const seriesId = `${querySpec.id}:${metric.id}`;
        const slot = (colorIndex % 8) + 1;
        colorIndex += 1;
        series.push({
          id: seriesId,
          label: querySpec.label
            ? `${querySpec.label} · ${baseLabel}`
            : baseLabel,
          unit: undefined,
          color: `hsl(var(--chart-${slot}))`,
          fillColor: `hsl(var(--chart-fill-${slot}))`,
        });

        for (const row of rows) {
          const rawVal = row[metricKey] ?? row[metric.measure];
          const numericVal =
            typeof rawVal === "number"
              ? rawVal
              : typeof rawVal === "string" && rawVal.trim() !== ""
                ? Number(rawVal)
                : null;
          const timeVal =
            typeof row.time_dimension === "string" ? row.time_dimension : null;
          if (timeVal) bucketTimeSet.add(timeVal);
          values.push({
            seriesId,
            queryId: querySpec.id,
            queryLabel: querySpec.label ?? querySpec.id,
            time: timeVal,
            value:
              numericVal !== null && Number.isFinite(numericVal)
                ? numericVal
                : null,
          });
        }
      } else {
        const grouped = new Map<string, Record<string, unknown>[]>();
        for (const row of rows) {
          const dimLabel = querySpec.dimensions
            .map((dim) => String(row[dim.field] ?? "Unknown"))
            .join(" · ");
          const list = grouped.get(dimLabel) ?? [];
          list.push(row);
          grouped.set(dimLabel, list);
        }

        for (const [dimLabel, dimRows] of grouped.entries()) {
          const seriesId = `${querySpec.id}:${metric.id}:${dimLabel}`;
          const slot = (colorIndex % 8) + 1;
          colorIndex += 1;
          series.push({
            id: seriesId,
            label: dimLabel,
            unit: undefined,
            color: `hsl(var(--chart-${slot}))`,
            fillColor: `hsl(var(--chart-fill-${slot}))`,
          });

          for (const row of dimRows) {
            const rawVal = row[metricKey] ?? row[metric.measure];
            const numericVal =
              typeof rawVal === "number"
                ? rawVal
                : typeof rawVal === "string" && rawVal.trim() !== ""
                  ? Number(rawVal)
                  : null;
            const timeVal =
              typeof row.time_dimension === "string"
                ? row.time_dimension
                : null;
            if (timeVal) bucketTimeSet.add(timeVal);
            values.push({
              seriesId,
              queryId: querySpec.id,
              queryLabel: dimLabel,
              time: timeVal,
              value:
                numericVal !== null && Number.isFinite(numericVal)
                  ? numericVal
                  : null,
            });
          }
        }
      }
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

  if (!notification) return;
  const { automationRun } = notification;
  const { automation } = automationRun;

  if (automation.projectId !== params.projectId || automation.deletedAt) {
    return;
  }

  // Strictly deliver only when the automation run succeeded.
  if (automationRun.status !== "SUCCEEDED") {
    logger.info(
      "Skipping automation notification delivery for non-succeeded run",
      {
        projectId: params.projectId,
        automationRunId: params.automationRunId,
        runStatus: automationRun.status,
      },
    );
    return;
  }

  if (notification.status === "DELIVERED") {
    return;
  }

  const enabledDestinations = automation.notificationDestinations;
  if (enabledDestinations.length === 0) {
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

  const resolvedLink = resolveNotificationLink(notification.link);
  const mrkdwnBody = formatSlackMrkdwn(notification.text);
  const bodyChunks = splitSlackMrkdwn(mrkdwnBody || notification.text);

  let hasRetryableFailure = false;
  let lastError: Error | null = null;

  for (const destination of enabledDestinations) {
    const prior = resultsByDestination.get(destination.id);
    if (prior?.status === "DELIVERED") {
      continue;
    }

    if (destination.type === "SLACK") {
      const configParsed = HaloAutomationSlackDestinationConfigSchema.safeParse(
        destination.config,
      );
      if (!configParsed.success) {
        resultsByDestination.set(destination.id, {
          destinationId: destination.id,
          type: "SLACK",
          status: "FAILED",
          error: "Invalid Slack destination configuration.",
        });
        continue;
      }

      const { channelId } = configParsed.data;
      try {
        const slackService = SlackService.getInstance();
        const client = await slackService.getWebClientForProject(
          params.projectId,
        );

        const blocks: Record<string, unknown>[] = [
          {
            type: "header",
            text: {
              type: "plain_text",
              text: notification.title.slice(0, 150),
              emoji: true,
            },
          },
          ...bodyChunks.map((chunk) => ({
            type: "section",
            text: {
              type: "mrkdwn",
              text: chunk,
            },
          })),
        ];

        if (resolvedLink) {
          blocks.push({
            type: "actions",
            elements: [
              {
                type: "button",
                text: {
                  type: "plain_text",
                  text: "Open in Langfuse",
                  emoji: true,
                },
                url: resolvedLink,
              },
            ],
          });
        }

        blocks.push({
          type: "context",
          elements: [
            {
              type: "mrkdwn",
              text: `Halo automation · *${escapeSlackMrkdwn(automation.name)}*`,
            },
          ],
        });

        const sent = await slackService.sendMessage({
          client,
          channelId,
          blocks,
          text: notification.title,
        });

        let missingScope = false;
        const fallbackBlocks: string[] = [];

        for (const attachment of attachments) {
          if (!missingScope && attachment.pngBuffer) {
            try {
              await slackService.uploadFile({
                client,
                channelId,
                file: attachment.pngBuffer,
                filename: attachment.filename,
                title: attachment.title,
              });
              continue;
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
                    channelId,
                    automationRunId: params.automationRunId,
                  },
                );
              } else {
                logger.warn(
                  "Failed to upload report block PNG to Slack; falling back to text/table block",
                  {
                    error: uploadError,
                    projectId: params.projectId,
                    channelId,
                    blockId: attachment.blockId,
                  },
                );
              }
            }
          }
          fallbackBlocks.push(attachment.fallbackMrkdwn);
        }

        if (fallbackBlocks.length > 0) {
          const fallbackSlackBlocks: Record<string, unknown>[] =
            fallbackBlocks.flatMap((fb) =>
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
          await slackService.sendMessage({
            client,
            channelId,
            blocks: fallbackSlackBlocks,
            text: `${notification.title} — report blocks`,
          });
        }

        resultsByDestination.set(destination.id, {
          destinationId: destination.id,
          type: "SLACK",
          status: "DELIVERED",
          channelId: sent.channel,
          messageTs: sent.messageTs,
          ...(fallbackBlocks.length > 0 ? { imageFallback: true } : {}),
          deliveredAt: new Date().toISOString(),
        });
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "Failed to deliver to Slack";
        const isNonRetryable =
          (error instanceof SlackApiError &&
            error.slackErrorCode !== undefined &&
            NON_RETRYABLE_SLACK_ERRORS.has(error.slackErrorCode)) ||
          message.includes("Slack integration not found");

        resultsByDestination.set(destination.id, {
          destinationId: destination.id,
          type: "SLACK",
          status: "FAILED",
          channelId,
          error: message,
        });

        if (!isNonRetryable) {
          hasRetryableFailure = true;
          lastError = error instanceof Error ? error : new Error(String(error));
        }
      }
    }
  }

  const allResults = [...resultsByDestination.values()];
  const allDelivered = enabledDestinations.every(
    (d) => resultsByDestination.get(d.id)?.status === "DELIVERED",
  );

  if (allDelivered) {
    await prisma.haloAutomationRunNotification.update({
      where: { id: notification.id },
      data: {
        status: "DELIVERED",
        deliveredAt: new Date(),
        deliveryResults: allResults,
      },
    });
    return;
  }

  if (hasRetryableFailure && !params.isFinalAttempt) {
    await prisma.haloAutomationRunNotification.update({
      where: { id: notification.id },
      data: {
        status: "PENDING",
        deliveryResults: allResults,
      },
    });
    throw lastError ?? new Error("Transient error delivering notification");
  }

  await prisma.haloAutomationRunNotification.update({
    where: { id: notification.id },
    data: {
      status: "FAILED",
      deliveryResults: allResults,
    },
  });
}
