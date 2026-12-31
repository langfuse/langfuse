import { randomUUID } from "node:crypto";
import { MCPClient } from "@mastra/mcp";
import { prisma } from "@langfuse/shared/src/db";
import {
  InAppAgentTaskPollQueue,
  logger,
  QueueJobs,
  type InAppAgentTaskPollQueueEventType,
} from "@langfuse/shared/src/server";
import { deleteApiKeys } from "@langfuse/shared/src/server/auth/apiKeys";
import {
  AgUiContextSchema,
  buildInAppAgentTaskNotification,
  IN_APP_AGENT_TASK_NOTIFICATION_MAX_BODY_CHARS,
  type AgUiContext,
  type InAppAgentTerminalTaskStatus,
} from "@langfuse/shared/in-app-agent";
import { deliverTaskNotificationInTransaction } from "@langfuse/shared/in-app-agent/server/runLifecycle";
import { z } from "zod";
import { createTemporaryMcpKey } from "./createTemporaryMcpKey";
import {
  MIN_TASK_POLL_INTERVAL_MS,
  type StartedMcpTask,
} from "./runtime/backgroundTasks";
import {
  IN_APP_AGENT_MCP_USER_AGENT,
  LANGFUSE_MCP_TOOLSET_NAME,
} from "./runtime/tools";
import { resolveUserProjectAccess } from "./userProjectAccess";

/**
 * Halo's background tasks on the worker. There is no task table: the tool
 * result in the conversation records that a task started, the task
 * notification records that it was reported, and a chain of delayed poll jobs
 * carries the task in between. Each job reads the task once with `tasks/get`
 * under a short-lived key for the user who started it, then either enqueues
 * the next poll or starts the run that reports the outcome.
 */

/** After a failed poll, wait at most this long before the next one. */
const MAX_RETRY_DELAY_MS = 5 * 60_000;
/** The poll key only needs to outlive one `tasks/get`. */
const POLL_KEY_TTL_MS = 2 * 60_000;

/** -32602, which `tasks/get` answers for a task the server does not know. */
const UNKNOWN_TASK_ERROR_CODE = -32602;

const taskApiKeyName = "In-app agent task poller";

type TaskPoll = InAppAgentTaskPollQueueEventType;

type TaskOutcome =
  | { status: "working" }
  | { status: InAppAgentTerminalTaskStatus; body: string };

const EXPIRED_OUTCOME = {
  status: "expired",
  body: "The task did not finish before it expired. Check the feature it ran in for its state.",
} as const satisfies TaskOutcome;

/** Schedules the first poll of a task a Halo run started. */
export async function startInAppAgentTaskPolling(params: {
  projectId: string;
  conversationId: string;
  triggeredByUserId: string;
  context: AgUiContext;
  task: StartedMcpTask;
}): Promise<void> {
  await enqueuePoll(
    {
      projectId: params.projectId,
      conversationId: params.conversationId,
      taskId: params.task.taskId,
      toolName: params.task.toolName,
      triggeredByUserId: params.triggeredByUserId,
      context: params.context,
      pollIntervalMs: params.task.pollIntervalMs,
      expiresAt: params.task.expiresAt,
      attempt: 0,
    },
    params.task.pollIntervalMs,
  );
}

/**
 * Polls a task once. Every path ends by enqueueing the next poll, starting the
 * report run, or deciding the task needs nothing more, so a failure never
 * drops a task silently: it is retried after a backoff.
 */
export async function pollInAppAgentTask(
  poll: TaskPoll,
  deps: {
    mcpUrl: () => string;
    enqueueRun: (projectId: string, runId: string) => Promise<void>;
  },
): Promise<void> {
  // Once an ended task's outcome is read, every later poll carries it, so a
  // retry reports what was read even if the task expires or is forgotten.
  let current = poll;
  try {
    // Nothing is read or reported once the conversation is gone or its user
    // may no longer use the project; the poll chain ends here.
    if (!(await conversationExists(poll))) {
      logger.info("Stopped polling in-app agent task: conversation is gone", {
        projectId: poll.projectId,
        taskId: poll.taskId,
      });
      return;
    }
    // Keys are minted for the user who started the task, so their access is
    // checked again on every poll, as a run checks it on every start.
    const orgId = await userCanStillUseProject(poll);
    if (!orgId) {
      logger.info("Stopped polling in-app agent task: access is gone", {
        projectId: poll.projectId,
        taskId: poll.taskId,
      });
      return;
    }

    const outcome =
      poll.outcome ??
      (new Date(poll.expiresAt).getTime() <= Date.now()
        ? EXPIRED_OUTCOME
        : await readTask(poll, orgId, deps.mcpUrl));
    if (outcome.status === "working") {
      await enqueueNext(poll, poll.pollIntervalMs);
      return;
    }
    const ended = {
      status: outcome.status,
      body: outcome.body.slice(
        0,
        IN_APP_AGENT_TASK_NOTIFICATION_MAX_BODY_CHARS + 1,
      ),
    };
    current = { ...poll, outcome: ended };
    await deliverOutcome(current, ended, deps.enqueueRun);
  } catch (error) {
    logger.error("Failed to poll in-app agent task", {
      error,
      projectId: poll.projectId,
      taskId: poll.taskId,
    });
    await enqueueNext(current, retryDelay(current));
  }
}

/** The task's state, read with a key for the user who started it. */
async function readTask(
  poll: TaskPoll,
  orgId: string,
  mcpUrl: () => string,
): Promise<TaskOutcome> {
  const key = await prisma.$transaction((tx) =>
    createTemporaryMcpKey(tx, {
      orgId,
      projectId: poll.projectId,
      userId: poll.triggeredByUserId,
      name: taskApiKeyName,
      expiresAt: new Date(Date.now() + POLL_KEY_TTL_MS),
    }),
  );
  try {
    const client = new MCPClient({
      id: `in-app-agent-task-poll-${randomUUID()}`,
      servers: {
        [LANGFUSE_MCP_TOOLSET_NAME]: {
          url: new URL(mcpUrl()),
          requestInit: {
            headers: {
              Authorization: `Basic ${Buffer.from(`${key.publicKey}:${key.secretKey}`).toString("base64")}`,
              "User-Agent": IN_APP_AGENT_MCP_USER_AGENT,
            },
          },
          tasks: true,
        },
      },
    });
    try {
      return toOutcome(
        await client.tasks.get(LANGFUSE_MCP_TOOLSET_NAME, poll.taskId),
      );
    } catch (error) {
      if (!isUnknownTaskError(error)) throw error;
      return {
        status: "failed",
        body: "The Langfuse MCP server no longer knows this task, so its outcome is unknown. Check the feature it ran in before retrying.",
      };
    } finally {
      await client.disconnect().catch((error: unknown) => {
        logger.warn("Failed to close in-app agent task poll connection", {
          error,
          projectId: poll.projectId,
        });
      });
    }
  } finally {
    await deleteApiKeys(prisma, {
      id: key.id,
      projectId: poll.projectId,
      isInAppAgentKey: true,
    }).catch((error: unknown) => {
      logger.warn("Failed to delete in-app agent task poll key", {
        error,
        projectId: poll.projectId,
      });
    });
  }
}

/**
 * Starts the run that reports an ended task. A busy conversation gets the
 * report on a later poll, so it arrives once the current turn has ended,
 * however that turn ends.
 */
async function deliverOutcome(
  poll: TaskPoll,
  outcome: Exclude<TaskOutcome, { status: "working" }>,
  enqueueRun: (projectId: string, runId: string) => Promise<void>,
) {
  const context = z.array(AgUiContextSchema).safeParse(poll.context);
  const delivery = await prisma.$transaction((tx) =>
    deliverTaskNotificationInTransaction({
      tx,
      projectId: poll.projectId,
      conversationId: poll.conversationId,
      triggeredByUserId: poll.triggeredByUserId,
      taskId: poll.taskId,
      message: {
        id: `amsg_${randomUUID()}`,
        content: buildInAppAgentTaskNotification({
          taskId: poll.taskId,
          toolName: poll.toolName,
          status: outcome.status,
          body: outcome.body,
        }),
        context: context.success ? context.data : [],
      },
    }),
  );

  if (delivery.status === "busy") {
    await enqueueNext(poll, MIN_TASK_POLL_INTERVAL_MS);
    return;
  }
  logger.info("In-app agent task ended", {
    projectId: poll.projectId,
    taskId: poll.taskId,
    status: outcome.status,
    delivery: delivery.status,
  });
  if (delivery.status === "started") {
    await enqueueRun(poll.projectId, delivery.runId);
  }
}

async function enqueueNext(poll: TaskPoll, delayMs: number) {
  await enqueuePoll({ ...poll, attempt: poll.attempt + 1 }, delayMs);
}

async function enqueuePoll(poll: TaskPoll, delayMs: number) {
  const queue = InAppAgentTaskPollQueue.getInstance();
  if (!queue) {
    throw new Error("In-app agent task poll queue is unavailable");
  }
  await queue.add(
    QueueJobs.InAppAgentTaskPollJob,
    {
      timestamp: new Date(),
      id: randomUUID(),
      name: QueueJobs.InAppAgentTaskPollJob,
      payload: poll,
    },
    // One job per poll: a repeated enqueue of the same poll is a no-op.
    { delay: delayMs, jobId: `${poll.taskId}.${poll.attempt}` },
  );
}

/** Backs off after failures, longer than the poll interval and capped. */
function retryDelay(poll: TaskPoll) {
  return Math.min(poll.pollIntervalMs * 6, MAX_RETRY_DELAY_MS);
}

async function conversationExists(poll: TaskPoll): Promise<boolean> {
  const conversation = await prisma.inAppAgentConversation.findFirst({
    where: {
      id: poll.conversationId,
      projectId: poll.projectId,
      deletedAt: null,
    },
    select: { id: true },
  });
  return conversation !== null;
}

/**
 * The project's organization id while the task's user may still use Halo in
 * it: the project exists, AI features are on and they can read the project.
 */
async function userCanStillUseProject(poll: TaskPoll): Promise<string | null> {
  const project = await prisma.project.findFirst({
    where: { id: poll.projectId, deletedAt: null },
    select: {
      orgId: true,
      organization: { select: { aiFeaturesEnabled: true } },
    },
  });
  if (!project?.organization.aiFeaturesEnabled) return null;
  const access = await resolveUserProjectAccess({
    userId: poll.triggeredByUserId,
    projectId: poll.projectId,
    orgId: project.orgId,
    authorizedByAutomation: false,
  });
  return access ? project.orgId : null;
}

type DetailedTask = Awaited<ReturnType<MCPClient["tasks"]["get"]>>;

function toOutcome(task: DetailedTask): TaskOutcome {
  const statusMessage = task.statusMessage ?? null;
  switch (task.status) {
    case "working":
    case "input_required":
      return { status: "working" };
    case "completed":
      return { status: "completed", body: callToolResultText(task.result) };
    case "failed":
      return {
        status: "failed",
        body: `The task failed: ${task.error.message}`,
      };
    case "cancelled":
      return {
        status: "cancelled",
        body: `The task was cancelled${statusMessage ? `: ${statusMessage}` : "."}`,
      };
  }
}

/** The text a model reads from a `CallToolResult`. */
function callToolResultText(result: unknown): string {
  if (typeof result !== "object" || result === null) {
    return JSON.stringify(result);
  }
  const { content, structuredContent, isError } = result as {
    content?: unknown;
    structuredContent?: unknown;
    isError?: unknown;
  };
  const text = Array.isArray(content)
    ? content
        .flatMap((part: unknown) =>
          typeof part === "object" &&
          part !== null &&
          (part as { type?: unknown }).type === "text" &&
          typeof (part as { text?: unknown }).text === "string"
            ? [(part as { text: string }).text]
            : [],
        )
        .join("\n")
    : "";
  const body =
    text ||
    (structuredContent !== undefined ? JSON.stringify(structuredContent) : "");
  return isError === true ? `The task ended with an error: ${body}` : body;
}

function isUnknownTaskError(error: unknown): boolean {
  for (
    let current: unknown = error;
    typeof current === "object" && current !== null;
    current = (current as { cause?: unknown }).cause
  ) {
    if ((current as { code?: unknown }).code === UNKNOWN_TASK_ERROR_CODE) {
      return true;
    }
  }
  return false;
}
