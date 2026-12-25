import type { MCPClient } from "@mastra/mcp";
import { buildInAppAgentTaskHandleText } from "@langfuse/shared/in-app-agent";

/**
 * Background MCP tasks for Halo.
 *
 * With `tasks` on, Mastra's MCP client declares the tasks extension, and a tool
 * the server runs as a task answers with a task handle. Mastra then waits for
 * the task inside the tool call, and an abort cancels it. Halo runs are short
 * and tasks such as batch evaluations are not, so Halo never waits: the
 * client's wait is replaced by a hook that schedules the task's polling and
 * answers the tool call at once with the task handle, which the conversation
 * keeps as its record of the task. A poll job reports the outcome later.
 */

/** Poll at most this often, whatever the server suggests. */
export const MIN_TASK_POLL_INTERVAL_MS = 5_000;
/** Tasks are polled for at most this long, whatever their TTL. */
const MAX_TASK_TTL_MS = 7 * 24 * 60 * 60_000;

/** A task a tool call started, as its handle described it. */
export type StartedMcpTask = {
  taskId: string;
  toolName: string;
  pollIntervalMs: number;
  /** When polling stops: the task's TTL, capped. */
  expiresAt: string;
};

export type OnMcpTaskStarted = (task: StartedMcpTask) => Promise<void>;

type McpTaskHandle = {
  taskId: string;
  status: string;
  createdAt: string;
  ttlMs?: number | null;
  pollIntervalMs?: number;
};

type ServerClientInternals = {
  awaitToolTask?: (toolName: string, task: McpTaskHandle) => Promise<unknown>;
};

/**
 * Makes one server's tool calls return as soon as the server starts a task.
 * Call after tool discovery, which creates the server's client; tools look the
 * wait up on that client at call time.
 *
 * This replaces a private method of `@mastra/mcp` (2.11), so it checks that the
 * method exists and fails the run loudly when an upgrade removed it: a silent
 * fallback would block runs on tasks again.
 */
export function returnMcpTasksWithoutWaiting(params: {
  mcpClient: MCPClient;
  serverName: string;
  onTaskStarted: OnMcpTaskStarted;
}): void {
  const clients = (
    params.mcpClient as unknown as {
      mcpClientsById?: Map<string, ServerClientInternals>;
    }
  ).mcpClientsById;
  const client = clients?.get(params.serverName);
  if (!client || typeof client.awaitToolTask !== "function") {
    throw new Error(
      `Can't run MCP tasks of "${params.serverName}" in the background: @mastra/mcp no longer exposes the task wait this relies on`,
    );
  }

  client.awaitToolTask = async (toolName, task) => {
    const started = toStartedTask(toolName, task);
    await params.onTaskStarted(started);
    return {
      content: [{ type: "text", text: buildInAppAgentTaskHandleText(started) }],
    };
  };
}

function toStartedTask(toolName: string, task: McpTaskHandle): StartedMcpTask {
  const createdAt = new Date(task.createdAt).getTime();
  const startedAt = Number.isNaN(createdAt) ? Date.now() : createdAt;
  const ttlMs = Math.min(task.ttlMs ?? MAX_TASK_TTL_MS, MAX_TASK_TTL_MS);
  return {
    taskId: task.taskId,
    toolName,
    pollIntervalMs: Math.max(
      task.pollIntervalMs ?? MIN_TASK_POLL_INTERVAL_MS,
      MIN_TASK_POLL_INTERVAL_MS,
    ),
    expiresAt: new Date(startedAt + ttlMs).toISOString(),
  };
}
