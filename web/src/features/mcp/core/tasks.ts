/**
 * Long-running tools as tasks of the MCP tasks extension
 * (`io.modelcontextprotocol/tasks`, protocol revision 2026-07-28).
 *
 * The SDK's `TasksExtension` serves the protocol: `tasks/get`, `tasks/update`
 * and `tasks/cancel`, advertising the extension, and refusing task results to
 * requests that did not declare it. This module gives it a store. The work a
 * task stands for is a durable record its feature already keeps (a batch
 * action, a topic snapshot), so the store keeps nothing: a task id names its
 * kind, its project and the feature's own reference, and every read asks the
 * kind for the task's current state.
 *
 * To add a task tool: write an `McpTaskKind`, list it in the feature module's
 * `taskKinds`, and from the tool that starts the work answer with
 * `createTaskResult(...)` when it returns a task.
 *
 * Every task request counts as `langfuse.mcp.task`, tagged with the task's
 * `kind`, the `operation` (create, get, update, cancel) and its `outcome`:
 * for create, `task` or `inline` (the client did not declare the extension
 * and got the plain result); for get, the task's status; otherwise
 * `ok`/`cancelled`, `not_found`, `rejected` (a client error, such as
 * cancelling a kind that cannot stop) or `error`.
 */

import {
  ProtocolError,
  ProtocolErrorCode,
  type CallToolResult,
  type ClientCapabilities,
  type ServerContext as McpRequestContext,
} from "@modelcontextprotocol/server";
import {
  TASKS_EXTENSION_ID,
  TasksExtension,
  declaresTasksExtension,
  type CreateTaskParams,
  type DetailedTask,
  type Task,
  type TaskStore,
  type TaskToolResult,
} from "@modelcontextprotocol/server/ext/tasks";
import { z } from "zod";
import { ForbiddenError, LangfuseNotFoundError } from "@langfuse/shared";
import { recordIncrement } from "@langfuse/shared/src/server";
import type { ProjectAction } from "@langfuse/shared/rbac";
import { authorizeProject } from "@/src/features/rbac/authorize";
import type { AuthorizedServerContext, ServerContext } from "../types";
import { formatErrorForUser } from "./error-formatting";

/** A task's state as a kind reports it; ids and timing hints are added here. */
export type McpTaskState = {
  createdAt: Date;
  lastUpdatedAt: Date;
  statusMessage?: string;
} & (
  | { status: "working" }
  | { status: "completed"; result: CallToolResult }
  | { status: "failed"; error: string }
  | { status: "cancelled" }
);

/** One kind of task, such as a batch evaluation: how to read and stop it. */
export interface McpTaskKind {
  /** Prefixes the kind's task ids; lowercase letters only. */
  name: string;
  /** Checked in the task's project before every read and cancel. */
  action: ProjectAction;
  /** How long a task stays readable, as told to clients. */
  ttlMs: number;
  /** How often clients are asked to poll. */
  pollIntervalMs: number;
  /**
   * Reads a task. Throw `LangfuseNotFoundError` or `ForbiddenError` for a
   * reference the caller may not see: both read as an unknown task.
   */
  get: (context: AuthorizedServerContext, ref: string) => Promise<McpTaskState>;
  /** Asks the task to stop; cooperative, so it may finish first. */
  cancel: (context: AuthorizedServerContext, ref: string) => Promise<void>;
}

/**
 * The tasks extension for one request, or none when no enabled feature has
 * task kinds. Its store checks this request's API key on every task request.
 */
export function createMcpTasksExtension(
  context: ServerContext,
  kinds: readonly McpTaskKind[],
): TasksExtension | undefined {
  if (kinds.length === 0) return undefined;
  return new TasksExtension(new McpTaskKindStore(context, kinds), {
    // Tasks are not bound to an SDK principal: API keys are not OAuth
    // clients, and the store authorizes the key on every request instead.
    principal: () => undefined,
  });
}

/** Whether a request's declared capabilities include the tasks extension. */
export function clientDeclaresTasks(
  capabilities: ClientCapabilities | undefined,
): boolean {
  return Object.hasOwn(capabilities?.extensions ?? {}, TASKS_EXTENSION_ID);
}

/**
 * The task handle a tool answers with, when the request declared the tasks
 * extension and this server serves tasks. Otherwise `undefined`, and the tool
 * answers without a task.
 */
export async function createTaskResult(params: {
  context: AuthorizedServerContext;
  request: McpRequestContext | undefined;
  kind: McpTaskKind;
  ref: string;
}): Promise<TaskToolResult | undefined> {
  const { context, request, kind, ref } = params;
  if (!context.tasksExtension || !request || !declaresTasksExtension(request)) {
    recordTaskOperation(kind.name, "create", "inline");
    return undefined;
  }
  const task = await context.tasksExtension.create(request, {
    ttlMs: kind.ttlMs,
    pollIntervalMs: kind.pollIntervalMs,
    context: { taskId: encodeTaskId(kind, context.projectId, ref) },
  });
  recordTaskOperation(kind.name, "create", "task");
  return task;
}

type TaskOperation = "create" | "get" | "update" | "cancel";

function recordTaskOperation(
  kind: string,
  operation: TaskOperation,
  outcome: string,
) {
  recordIncrement("langfuse.mcp.task", 1, { kind, operation, outcome });
}

/** Runs a task request and counts it, by the outcome it resolves to or throws. */
async function countTaskOperation<T>(
  kind: string,
  operation: TaskOperation,
  fn: () => Promise<T>,
  outcome: (result: T) => string,
): Promise<T> {
  try {
    const result = await fn();
    recordTaskOperation(kind, operation, outcome(result));
    return result;
  } catch (error) {
    const rejected =
      error instanceof ProtocolError &&
      error.code !== ProtocolErrorCode.InternalError;
    recordTaskOperation(kind, operation, rejected ? "rejected" : "error");
    throw error;
  }
}

/** isTaskResult recognizes the task handle a tool answers with. */
export function isTaskResult(result: unknown): result is TaskToolResult {
  return (
    typeof result === "object" &&
    result !== null &&
    (result as { resultType?: unknown }).resultType === "task"
  );
}

/**
 * A `TaskStore` without storage: a task id encodes where the work's own record
 * is, and the task's kind reads and cancels it. Unknown, malformed and foreign
 * ids all resolve as unknown tasks, so ids reveal nothing.
 */
class McpTaskKindStore implements TaskStore {
  constructor(
    private readonly context: ServerContext,
    private readonly kinds: readonly McpTaskKind[],
  ) {}

  /**
   * The handle for work its tool has just started. It reads nothing, so once
   * the work exists the call cannot fail on a read: the task starts as
   * `working`, and tasks/get reports its actual state.
   */
  async create(params: CreateTaskParams): Promise<Task> {
    const taskId = params.context?.taskId;
    const task = typeof taskId === "string" ? this.resolve(taskId) : undefined;
    if (typeof taskId !== "string" || !task) {
      throw new ForbiddenError("This API key cannot read the task it started.");
    }
    const now = new Date().toISOString();
    return {
      taskId,
      status: "working",
      createdAt: now,
      lastUpdatedAt: now,
      ttlMs: task.kind.ttlMs,
      pollIntervalMs: task.kind.pollIntervalMs,
    };
  }

  async get(taskId: string): Promise<DetailedTask | undefined> {
    return countTaskOperation(
      this.kindName(taskId),
      "get",
      () => this.read(taskId),
      (task) => task?.status ?? "not_found",
    );
  }

  /** No task asks the client for input, so an update of a known task changes nothing. */
  async update(taskId: string): Promise<boolean> {
    return countTaskOperation(
      this.kindName(taskId),
      "update",
      async () => (await this.read(taskId)) !== undefined,
      (known) => (known ? "ok" : "not_found"),
    );
  }

  async cancel(taskId: string): Promise<boolean> {
    return countTaskOperation(
      this.kindName(taskId),
      "cancel",
      async () => {
        const task = this.resolve(taskId);
        if (!task) return false;
        const cancelled = await withTaskErrors(async () => {
          await task.kind.cancel(task.context, task.ref);
          return true;
        });
        return cancelled ?? false;
      },
      (cancelled) => (cancelled ? "cancelled" : "not_found"),
    );
  }

  private async read(taskId: string): Promise<DetailedTask | undefined> {
    const task = this.resolve(taskId);
    if (!task) return undefined;
    const state = await withTaskErrors(() =>
      task.kind.get(task.context, task.ref),
    );
    return state && toDetailedTask(task.kind, taskId, state);
  }

  /** The kind a task id names, as a metric tag: a served kind or `unknown`. */
  private kindName(taskId: string): string {
    const prefix = taskId.slice(0, taskId.indexOf("_"));
    return this.kinds.some((k) => k.name === prefix) ? prefix : "unknown";
  }

  /** The kind, project and reference a task id names, if this key may read it. */
  private resolve(taskId: string) {
    const separator = taskId.indexOf("_");
    const kind = this.kinds.find((k) => k.name === taskId.slice(0, separator));
    if (!kind) return undefined;

    const decoded = decodeTaskPayload(taskId.slice(separator + 1));
    if (!decoded) return undefined;
    const { projectId, ref } = decoded;

    // A key bound to a project reads only that project's tasks; a key bound
    // to no project reads any project it may act in.
    const boundProjectId = this.context.projectId;
    if (boundProjectId !== undefined && boundProjectId !== projectId) {
      return undefined;
    }
    if (!authorizeProject(this.context.auth, kind.action, projectId).success) {
      return undefined;
    }

    return { kind, ref, context: { ...this.context, projectId } };
  }
}

/** `<kind>_<base64url(JSON [projectId, ref])>` */
function encodeTaskId(kind: McpTaskKind, projectId: string, ref: string) {
  const payload = Buffer.from(JSON.stringify([projectId, ref]));
  return `${kind.name}_${payload.toString("base64url")}`;
}

function decodeTaskPayload(payload: string) {
  try {
    const parsed = z
      .tuple([z.string().min(1), z.string().min(1)])
      .safeParse(
        JSON.parse(Buffer.from(payload, "base64url").toString()) as unknown,
      );
    return parsed.success
      ? { projectId: parsed.data[0], ref: parsed.data[1] }
      : undefined;
  } catch {
    return undefined;
  }
}

function toDetailedTask(
  kind: McpTaskKind,
  taskId: string,
  state: McpTaskState,
): DetailedTask {
  const task = {
    taskId,
    ...(state.statusMessage ? { statusMessage: state.statusMessage } : {}),
    createdAt: state.createdAt.toISOString(),
    lastUpdatedAt: state.lastUpdatedAt.toISOString(),
    ttlMs: kind.ttlMs,
    pollIntervalMs: kind.pollIntervalMs,
  };
  switch (state.status) {
    case "completed":
      return { ...task, status: "completed", result: state.result };
    case "failed":
      return {
        ...task,
        status: "failed",
        error: { code: ProtocolErrorCode.InternalError, message: state.error },
      };
    case "working":
    case "cancelled":
      return { ...task, status: state.status };
  }
}

/** Not found and forbidden resolve as `undefined`, which the SDK answers as an unknown task. */
async function withTaskErrors<T>(fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (error) {
    if (
      error instanceof LangfuseNotFoundError ||
      error instanceof ForbiddenError
    ) {
      return undefined;
    }
    const { code, message } = formatErrorForUser(error);
    throw new ProtocolError(code, message);
  }
}
