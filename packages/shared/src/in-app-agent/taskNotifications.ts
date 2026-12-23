/**
 * Halo's background tasks: MCP tasks (`io.modelcontextprotocol/tasks`) a tool
 * call started and the run did not wait for. When one ends, its conversation
 * gets a follow-up user message carrying a task notification, which starts a
 * run (or queues behind the active one) so Halo can report the outcome.
 *
 * The notification is plain text in a user message so that replay, compaction
 * and every model provider handle it like any other turn. The UI recognizes it
 * by its tag and shows it as a task card instead of a user bubble.
 */

export const IN_APP_AGENT_TASK_STATUSES = [
  "working",
  "completed",
  "failed",
  "cancelled",
  "expired",
] as const;

export type InAppAgentTaskStatus = (typeof IN_APP_AGENT_TASK_STATUSES)[number];

export type InAppAgentTerminalTaskStatus = Exclude<
  InAppAgentTaskStatus,
  "working"
>;

/** A background task as the UI lists it. */
export type InAppAgentBackgroundTask = {
  id: string;
  toolName: string;
  status: InAppAgentTaskStatus;
  statusMessage: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type InAppAgentTaskNotification = {
  taskId: string;
  toolName: string;
  status: InAppAgentTerminalTaskStatus;
  /** The task's result or error, as the model reads it. */
  body: string;
};

/** Longest task result text a notification carries; the rest is cut. */
export const IN_APP_AGENT_TASK_NOTIFICATION_MAX_BODY_CHARS = 20_000;

const TAG = "task-notification";

const PREAMBLE =
  "Sent automatically, not written by the user: a background task you started earlier has ended. Tell the user the outcome in a sentence or two, then continue with anything that depended on it.";

/** The user message content that reports a finished task to Halo. */
export function buildInAppAgentTaskNotification(
  notification: InAppAgentTaskNotification,
): string {
  const body =
    notification.body.length > IN_APP_AGENT_TASK_NOTIFICATION_MAX_BODY_CHARS
      ? `${notification.body.slice(0, IN_APP_AGENT_TASK_NOTIFICATION_MAX_BODY_CHARS)}\n[result truncated]`
      : notification.body;
  return [
    `<${TAG} task-id="${escapeAttribute(notification.taskId)}" tool="${escapeAttribute(notification.toolName)}" status="${notification.status}">`,
    PREAMBLE,
    "",
    body,
    `</${TAG}>`,
  ].join("\n");
}

const NOTIFICATION_PATTERN = new RegExp(
  `^<${TAG} task-id="([^"]*)" tool="([^"]*)" status="(${IN_APP_AGENT_TASK_STATUSES.filter((status) => status !== "working").join("|")})">\\n${escapeRegExp(PREAMBLE)}\\n\\n([\\s\\S]*)\\n</${TAG}>$`,
);

/** The notification a user message carries, or null for a message the user wrote. */
export function parseInAppAgentTaskNotification(
  content: string,
): InAppAgentTaskNotification | null {
  const match = NOTIFICATION_PATTERN.exec(content);
  if (!match) {
    return null;
  }
  const [, taskId, toolName, status, body] = match;
  return {
    taskId: unescapeAttribute(taskId ?? ""),
    toolName: unescapeAttribute(toolName ?? ""),
    status: status as InAppAgentTerminalTaskStatus,
    body: body ?? "",
  };
}

// Percent-encoding keeps quotes out of attribute values without an escape list.
function escapeAttribute(value: string) {
  return encodeURIComponent(value);
}

function unescapeAttribute(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function escapeRegExp(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
