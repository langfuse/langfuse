import { createTool } from "@mastra/core/tools";
import { Prisma, prisma } from "@langfuse/shared/src/db";
import {
  HaloAutomationCreateNotificationArgsSchema,
  IN_APP_AGENT_CREATE_NOTIFICATION_TOOL_NAME,
  type HaloAutomationNotificationDestinationType,
} from "@langfuse/shared/in-app-agent";

export type EnabledAutomationNotificationDestination = {
  id: string;
  type: HaloAutomationNotificationDestinationType;
  channelName: string;
};

const MAX_BLOCK_NESTING = 64;

export type FoundReportBlock = {
  id: string;
  schema: string;
  props: unknown;
};

export function findReportBlockById(
  blocks: unknown,
  targetBlockId: string,
  depth = 0,
): FoundReportBlock | null {
  if (depth > MAX_BLOCK_NESTING || !Array.isArray(blocks)) return null;

  for (const item of blocks) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id : null;
    const schema = typeof record.schema === "string" ? record.schema : null;

    if (id === targetBlockId && schema) {
      return { id, schema, props: record.props };
    }

    if (
      schema === "row@1" &&
      typeof record.props === "object" &&
      record.props !== null &&
      "children" in record.props
    ) {
      const found = findReportBlockById(
        (record.props as { children?: unknown }).children,
        targetBlockId,
        depth + 1,
      );
      if (found) return found;
    }
  }

  return null;
}

export async function loadReportDocumentBlocks(params: {
  reportId: string;
  revision: number;
  documentId: string;
}): Promise<{ title: string; blocks: unknown } | null> {
  const rows = await prisma.$queryRaw<{ title: string; blocks: unknown }[]>`
    SELECT title, blocks
    FROM (
      SELECT DISTINCT ON (document_id)
        title, blocks, deleted
      FROM report_version_documents
      WHERE report_id = ${params.reportId}
        AND report_version <= ${params.revision}
        AND document_id = ${params.documentId}
      ORDER BY document_id, report_version DESC
    ) latest
    WHERE NOT deleted
  `;
  return rows[0] ?? null;
}

export function formatAutomationNotificationInstruction(
  destinations: EnabledAutomationNotificationDestination[],
): string {
  const destinationList = destinations
    .map((d) => `${d.type} (#${d.channelName})`)
    .join(", ");

  return `<automation_notification>
Notifications are enabled for this automation (${destinationList}).
- Use the \`${IN_APP_AGENT_CREATE_NOTIFICATION_TOOL_NAME}\` tool to prepare a notification to be delivered deterministically after your run succeeds.
- You may call \`${IN_APP_AGENT_CREATE_NOTIFICATION_TOOL_NAME}\` at most once per run. Only call it when there is a meaningful update to send.
- Put your narrative summary directly in the \`text\` field. Do not attach \`text@1\` report blocks.
- You may optionally attach up to 5 \`chart@1\` or \`table@1\` blocks from reports you created or read via \`reportBlocks\`; they will be rendered as images for Slack.
- Optionally include a \`link\` (e.g. a Langfuse report or trace URL) so recipients can jump straight into Langfuse.
</automation_notification>`;
}

export function createAutomationNotificationTool(params: {
  projectId: string;
  automationRunId: string;
  ownerUserId: string;
  destinations: EnabledAutomationNotificationDestination[];
}) {
  return createTool({
    id: IN_APP_AGENT_CREATE_NOTIFICATION_TOOL_NAME,
    description:
      "Attach a notification to this automation run for deterministic delivery after the run completes. At most one notification can be created per run. Optionally reference chart@1 or table@1 report blocks (text@1 blocks are not allowed — include text directly in the notification text).",
    inputSchema: HaloAutomationCreateNotificationArgsSchema,
    execute: async (input) => {
      const parsed =
        HaloAutomationCreateNotificationArgsSchema.safeParse(input);
      if (!parsed.success) {
        return {
          ok: false,
          error: parsed.error.issues.map((i) => i.message).join("; "),
        };
      }

      const existing = await prisma.haloAutomationRunNotification.findUnique({
        where: { automationRunId: params.automationRunId },
        select: { id: true },
      });
      if (existing) {
        return {
          ok: false,
          error:
            "A notification has already been created for this run. Only one notification per run is supported.",
        };
      }

      const hasSlackDestination = params.destinations.some(
        (d) => d.type === "SLACK",
      );
      if (hasSlackDestination) {
        const slackIntegration = await prisma.slackIntegration.findUnique({
          where: { projectId: params.projectId },
          select: { id: true },
        });
        if (!slackIntegration) {
          return {
            ok: false,
            error: "Slack integration is no longer connected for this project.",
          };
        }
      }

      const validatedBlocks: NonNullable<typeof parsed.data.reportBlocks> = [];
      for (const ref of parsed.data.reportBlocks ?? []) {
        const report = await prisma.report.findFirst({
          where: {
            id: ref.reportId,
            projectId: params.projectId,
            ownerId: params.ownerUserId,
          },
          select: {
            id: true,
            versions: {
              orderBy: { version: "desc" },
              take: 1,
              select: { version: true },
            },
          },
        });
        if (!report) {
          return {
            ok: false,
            error: `Report "${ref.reportId}" was not found or is not accessible to this automation.`,
          };
        }

        const latestVersion = report.versions[0]?.version;
        const targetRevision = ref.revision ?? latestVersion;
        if (
          !targetRevision ||
          (latestVersion && targetRevision > latestVersion)
        ) {
          return {
            ok: false,
            error: `Report "${ref.reportId}" does not have revision ${ref.revision ?? "latest"}.`,
          };
        }

        const documentId = ref.documentId ?? "main";
        const document = await loadReportDocumentBlocks({
          reportId: report.id,
          revision: targetRevision,
          documentId,
        });
        if (!document) {
          return {
            ok: false,
            error: `Document "${documentId}" was not found in report "${ref.reportId}" at revision ${targetRevision}.`,
          };
        }

        const block = findReportBlockById(document.blocks, ref.blockId);
        if (!block) {
          return {
            ok: false,
            error: `Block "${ref.blockId}" was not found in report "${ref.reportId}" document "${documentId}".`,
          };
        }

        if (block.schema === "text@1") {
          return {
            ok: false,
            error: `Block "${ref.blockId}" is a text@1 block. Text blocks cannot be attached; include text directly in the notification "text" field. Only chart@1 and table@1 blocks are supported.`,
          };
        }

        if (block.schema !== "chart@1" && block.schema !== "table@1") {
          return {
            ok: false,
            error: `Block "${ref.blockId}" has unsupported schema "${block.schema}". Only chart@1 and table@1 blocks are supported.`,
          };
        }

        validatedBlocks.push({
          ...ref,
          documentId,
          revision: targetRevision,
        });
      }

      try {
        const created = await prisma.haloAutomationRunNotification.create({
          data: {
            automationRunId: params.automationRunId,
            title: parsed.data.title,
            text: parsed.data.text,
            link: parsed.data.link ?? null,
            reportBlocks: validatedBlocks,
            status: "PENDING",
          },
          select: { id: true },
        });

        return {
          ok: true,
          notificationId: created.id,
          attachedReportBlocks: validatedBlocks.length,
          destinations: params.destinations.map((d) => ({
            type: d.type,
            channelName: d.channelName,
          })),
        };
      } catch (error) {
        if (
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === "P2002"
        ) {
          return {
            ok: false,
            error:
              "A notification has already been created for this run. Only one notification per run is supported.",
          };
        }
        throw error;
      }
    },
  });
}
