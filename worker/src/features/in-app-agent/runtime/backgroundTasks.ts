import type { MCPClient } from "@mastra/mcp";

/**
 * Background MCP tasks for Halo.
 *
 * With `tasks` on, Mastra's MCP client declares the tasks extension, and a tool
 * the server runs as a task answers with a task handle. Mastra then waits for
 * the task inside the tool call, and an abort cancels it. Halo runs are short
 * and tasks such as batch evaluations are not, so Halo never waits: the
 * client's wait is replaced by a hook that records the task and answers the
 * tool call at once. The worker's task poller reports the outcome to the
 * conversation later.
 */

/** A task a tool call started, as its handle described it. */
export type StartedMcpTask = {
  taskId: string;
  toolName: string;
  createdAt: string;
  /** How long the server keeps the task readable; null when unbounded. */
  ttlMs: number | null;
  pollIntervalMs: number | null;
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
    await params.onTaskStarted({
      taskId: task.taskId,
      toolName,
      createdAt: task.createdAt,
      ttlMs: task.ttlMs ?? null,
      pollIntervalMs: task.pollIntervalMs ?? null,
    });
    return backgroundTaskToolResult(toolName, task.taskId);
  };
}

/** What the model reads when a tool call continues as a background task. */
function backgroundTaskToolResult(toolName: string, taskId: string) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify({
          status: "running_in_background",
          taskId,
          message: `${toolName} started and runs in the background. Its outcome arrives later as a <task-notification> message that starts a new turn, so do not wait, poll, or call ${toolName} again for this. Tell the user it is running and that you will report back, then continue with anything else they asked for.`,
        }),
      },
    ],
  };
}
