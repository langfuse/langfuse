/**
 * Halo's background tasks: MCP tasks (`io.modelcontextprotocol/tasks`) a tool
 * call started and the run did not wait for. The conversation's own events
 * are their record: the tool result holds the task handle, and once the task
 * ends, a follow-up user message carrying a task notification starts a run so
 * Halo can report the outcome. A task is pending between the two.
 *
 * The notification is plain text in a user message so that replay, compaction
 * and every model provider handle it like any other turn. The UI recognizes it
 * by its tag and shows it as a task card instead of a user bubble.
 */

export type InAppAgentTerminalTaskStatus =
  | "completed"
  | "failed"
  | "cancelled"
  | "expired";

const TERMINAL_STATUSES: readonly InAppAgentTerminalTaskStatus[] = [
  "completed",
  "failed",
  "cancelled",
  "expired",
];

/** A background task Halo started and has not reported yet, as the UI lists it. */
export type InAppAgentBackgroundTask = {
  taskId: string;
  toolName: string;
};

const HANDLE_STATUS = "running_in_background";

/**
 * The text of the tool result a call gets when its task continues in the
 * background. It is the conversation's record that the task started.
 */
export function buildInAppAgentTaskHandleText(params: {
  taskId: string;
  toolName: string;
  expiresAt: string;
}): string {
  return JSON.stringify({
    status: HANDLE_STATUS,
    taskId: params.taskId,
    toolName: params.toolName,
    expiresAt: params.expiresAt,
    message: `${params.toolName} started and runs in the background. Its outcome arrives later as a <task-notification> message that starts a new turn, so do not wait, poll, or call ${params.toolName} again for this. Tell the user it is running and that you will report back, then continue with anything else they asked for.`,
  });
}

type TaskHandle = InAppAgentBackgroundTask & { expiresAt: string };

/** The task handle a tool result carries, stored as the tool's `CallToolResult`. */
function parseInAppAgentTaskHandle(content: string): TaskHandle | null {
  if (!content.includes(HANDLE_STATUS)) return null;
  const texts = [content, ...callToolResultTexts(content)];
  for (const text of texts) {
    const handle = parseJson(text);
    if (
      isRecord(handle) &&
      handle.status === HANDLE_STATUS &&
      typeof handle.taskId === "string" &&
      typeof handle.toolName === "string" &&
      typeof handle.expiresAt === "string"
    ) {
      return {
        taskId: handle.taskId,
        toolName: handle.toolName,
        expiresAt: handle.expiresAt,
      };
    }
  }
  return null;
}

/**
 * Tasks the conversation started and has no report of yet: tool results that
 * hold a task handle without a later task notification for the same task.
 * Handles past their expiry are left out, since their report may never come.
 */
export function getPendingInAppAgentTasks(
  messages: ReadonlyArray<{ role: string; content?: unknown }>,
  now: Date = new Date(),
): InAppAgentBackgroundTask[] {
  const started = new Map<string, TaskHandle>();
  const reported = new Set<string>();
  for (const message of messages) {
    if (typeof message.content !== "string") continue;
    if (message.role === "tool") {
      const handle = parseInAppAgentTaskHandle(message.content);
      if (handle) started.set(handle.taskId, handle);
    } else if (message.role === "user") {
      const notification = parseInAppAgentTaskNotification(message.content);
      if (notification) reported.add(notification.taskId);
    }
  }
  return [...started.values()]
    .filter(
      (handle) =>
        !reported.has(handle.taskId) &&
        !(new Date(handle.expiresAt).getTime() <= now.getTime()),
    )
    .map(({ taskId, toolName }) => ({ taskId, toolName }));
}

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

/**
 * The text that identifies a task's notification inside stored events, where
 * the notification is a JSON string. Used to check a task was reported once.
 */
export function getInAppAgentTaskNotificationMarker(taskId: string): string {
  return JSON.stringify(`<${TAG} task-id="${escapeAttribute(taskId)}"`).slice(
    1,
    -1,
  );
}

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
  `^<${TAG} task-id="([^"]*)" tool="([^"]*)" status="(${TERMINAL_STATUSES.join("|")})">\\n${escapeRegExp(PREAMBLE)}\\n\\n([\\s\\S]*)\\n</${TAG}>$`,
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

function callToolResultTexts(content: string): string[] {
  const result = parseJson(content);
  if (!isRecord(result) || !Array.isArray(result.content)) return [];
  return result.content.flatMap((part: unknown) =>
    isRecord(part) && part.type === "text" && typeof part.text === "string"
      ? [part.text]
      : [],
  );
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
