import { createTool } from "@mastra/core/tools";

import {
  IN_APP_AGENT_BATCH_MAX_PAGES,
  IN_APP_AGENT_BATCH_MAX_STEPS,
  IN_APP_AGENT_BATCH_TIMEOUT_MS,
  IN_APP_AGENT_BATCH_TOOL_NAME,
  InAppAgentBatchArgsSchema,
  isInAppAgentBatchRef,
  toBareToolName,
  type InAppAgentBatchArgs,
  type InAppAgentBatchResult,
  type InAppAgentBatchStep,
  type InAppAgentBatchStepResult,
} from "@langfuse/shared/in-app-agent";
import {
  getInAppAgentRegistryToolName,
  IN_APP_AGENT_BATCH_EXCLUDED_MCP_TOOL_NAMES,
  IN_APP_AGENT_CURSOR_PAGINATED_MCP_TOOL_NAMES,
  type InAppAgentToolPolicy,
} from "@langfuse/shared/in-app-agent/server/mcpPolicy";
import {
  getToolFailureMessage,
  isRecord,
} from "@langfuse/shared/in-app-agent/server/toolErrors";
import { logger } from "@langfuse/shared/src/server";

import type { InAppAgentSandbox } from "./sandbox/types";
import { getToolCallId, hasCallableExecute } from "./tools";

/** Results up to this size are returned inline; larger ones go to a file. */
const INLINE_RESULT_MAX_CHARS = 2_000;
const PREVIEW_MAX_CHARS = 600;
const PREVIEW_ITEMS = 2;

const BATCH_TOOL_DESCRIPTION = [
  `Run up to ${IN_APP_AGENT_BATCH_MAX_STEPS} Langfuse tool calls in order, in a single step, without waiting for you between calls.`,
  'Use it when you already know the sequence: reading a long list across pages (set "paginate" on a cursor-paginated list tool such as listObservations, listScores, listPrompts, listExperiments, or listExperimentItems), or a chain of writes where later calls need ids from earlier ones, such as saving several widgets with saveDashboardWidget, creating a dashboard with createDashboard, then placing each widget with addDashboardPlacement.',
  'Use an earlier step\'s result as an argument value with { "$ref": "<stepId>.<path>" }: a dot path into that step\'s JSON result, array indexes allowed, for example "w1.widget.id", "dash.id", or "obs.data.0.traceId". A ref replaces the whole value; it is not interpolated into strings.',
  `The batch stops at the first failing step and skips the rest. The whole batch has a ${IN_APP_AGENT_BATCH_TIMEOUT_MS / 1000} second limit; steps not reached in time are reported as timeout.`,
  `Pagination follows meta.cursor for at most maxPages pages (default 4, max ${IN_APP_AGENT_BATCH_MAX_PAGES}) and merges all pages into one data array; when more pages remain, nextCursor is returned so you can continue.`,
  "If any step needs approval, the user approves the whole batch once, so the steps must already be final. Small results come back inline. Large results are saved to a JSON file under /workspace/batch and only a preview is returned: process those files with bash and jq instead of fetching the data again.",
  "Do not use it for a single call, or when you must look at a result before deciding the next call.",
].join(" ");

type ExecutableTool = {
  execute: (input: unknown, context: unknown) => Promise<unknown>;
};

class BatchStepError extends Error {}
class BatchTimeoutError extends Error {}
class BatchNotStartedError extends BatchTimeoutError {}
/** The run was cancelled; rethrown so the run unwinds instead of continuing. */
class BatchCancelledError extends Error {}

/** One MCP call made inside a batch, reported for tracing. */
export type InAppAgentBatchTracedCall = {
  batchToolCallId: string;
  stepId: string;
  /** 1-based page number, set for paginated steps. */
  page?: number;
  /** Prefixed (`langfuse_*`) tool name, as direct calls are traced. */
  toolName: string;
  /** Args as sent, with refs and cursors resolved. */
  args: unknown;
  startTime: Date;
  endTime: Date;
  output?: unknown;
  error?: string;
};

type OnBatchToolCall = (call: InAppAgentBatchTracedCall) => void;

type BatchStepValue = {
  value: unknown;
  pages?: number;
  items?: number;
  nextCursor?: string;
};

export function createBatchTool(params: {
  /** Prefixed (`langfuse_*`), availability-filtered, unsilenced MCP tools. */
  tools: Record<string, unknown>;
  policy: InAppAgentToolPolicy;
  sandbox: InAppAgentSandbox;
  onToolCall?: OnBatchToolCall;
}) {
  return createTool({
    id: IN_APP_AGENT_BATCH_TOOL_NAME,
    description: BATCH_TOOL_DESCRIPTION,
    inputSchema: InAppAgentBatchArgsSchema,
    // A batch that cannot run skips the approval pause and fails before any
    // step runs, so the user is never asked to approve something doomed.
    requireApproval: (input) => {
      const parsed = InAppAgentBatchArgsSchema.safeParse(input);
      if (
        !parsed.success ||
        parsed.data.steps.some((step) => getStepProblem(step, params.tools))
      ) {
        return false;
      }

      return parsed.data.steps.some((step) => {
        const registryToolName = getInAppAgentRegistryToolName(
          `langfuse_${toBareToolName(step.tool)}`,
        );
        return (
          registryToolName !== undefined &&
          !params.policy.autoApproved.has(registryToolName)
        );
      });
    },
    execute: async (input, context) =>
      runBatch({
        input,
        context,
        tools: params.tools,
        sandbox: params.sandbox,
        onToolCall: params.onToolCall,
      }),
  });
}

/** Why a step can never run, checked for every step before any of them runs. */
function getStepProblem(
  step: InAppAgentBatchStep,
  tools: Record<string, unknown>,
): string | undefined {
  const bareToolName = toBareToolName(step.tool);
  const registryToolName = getInAppAgentRegistryToolName(
    `langfuse_${bareToolName}`,
  );

  if (
    !registryToolName ||
    IN_APP_AGENT_BATCH_EXCLUDED_MCP_TOOL_NAMES.has(registryToolName) ||
    !hasCallableExecute(tools[`langfuse_${bareToolName}`])
  ) {
    return `Tool "${bareToolName}" is not available in a batch.`;
  }

  if (
    step.paginate &&
    !IN_APP_AGENT_CURSOR_PAGINATED_MCP_TOOL_NAMES.has(registryToolName)
  ) {
    return `"${bareToolName}" does not support paginate. Remove paginate or use a cursor-paginated list tool.`;
  }

  return undefined;
}

const STOP_NOTES = {
  timeout: `The batch hit its ${IN_APP_AGENT_BATCH_TIMEOUT_MS / 1000} second limit. A write that was in flight may still have completed; check before retrying it.`,
  error:
    "The batch stopped at the failed step. Earlier steps completed and are not rolled back; later steps did not run.",
} as const;

async function runBatch(params: {
  input: InAppAgentBatchArgs;
  context: unknown;
  tools: Record<string, unknown>;
  sandbox: InAppAgentSandbox;
  onToolCall?: OnBatchToolCall;
}): Promise<InAppAgentBatchResult> {
  const startedAt = Date.now();
  const problems = params.input.steps.map((step) =>
    getStepProblem(step, params.tools),
  );

  if (problems.some(Boolean)) {
    return {
      status: "failed",
      elapsedMs: 0,
      steps: params.input.steps.map((step, index) => {
        const problem = problems[index];
        return {
          id: step.id,
          tool: toBareToolName(step.tool),
          status: problem ? "error" : "skipped",
          ...(problem ? { error: problem } : {}),
        };
      }),
      note: "Nothing ran: fix the failed steps and send the whole batch again.",
    };
  }

  const deadline = startedAt + IN_APP_AGENT_BATCH_TIMEOUT_MS;
  const toolCallId = getToolCallId(params.context);
  const batchId = toFileSegment(toolCallId ?? `batch-${startedAt}`);
  const onToolCall =
    toolCallId && params.onToolCall
      ? reportSafely(toolCallId, params.onToolCall)
      : undefined;
  const values = new Map<string, unknown>();
  const steps: InAppAgentBatchStepResult[] = [];
  const pendingFiles: { stepId: string; value: unknown }[] = [];
  let stoppedBy: "error" | "timeout" | undefined;

  for (const step of params.input.steps) {
    const tool = toBareToolName(step.tool);

    if (stoppedBy) {
      steps.push({
        id: step.id,
        tool,
        status: stoppedBy === "timeout" ? "timeout" : "skipped",
      });
      continue;
    }

    const stepStartedAt = Date.now();
    try {
      const outcome = await runStep({
        step,
        values,
        tools: params.tools,
        context: params.context,
        deadline,
        onToolCall,
      });
      values.set(step.id, outcome.value);

      const serialized = safeStringify(outcome.value);
      const isInline = serialized.length <= INLINE_RESULT_MAX_CHARS;
      steps.push({
        id: step.id,
        tool,
        status: "ok",
        ms: Date.now() - stepStartedAt,
        ...(outcome.pages !== undefined ? { pages: outcome.pages } : {}),
        ...(outcome.items !== undefined ? { items: outcome.items } : {}),
        ...(outcome.nextCursor ? { nextCursor: outcome.nextCursor } : {}),
        preview: isInline ? serialized : buildPreview(outcome.value),
      });

      if (!isInline) {
        pendingFiles.push({ stepId: step.id, value: outcome.value });
      }
    } catch (error) {
      if (error instanceof BatchCancelledError) {
        throw error;
      }

      const isTimeout = error instanceof BatchTimeoutError;
      stoppedBy = isTimeout ? "timeout" : "error";
      steps.push({
        id: step.id,
        tool,
        status: isTimeout ? "timeout" : "error",
        ms: Date.now() - stepStartedAt,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // Files are written after the calls so sandbox start-up never eats into the
  // tool-call time limit.
  const savedFiles = await writeResultFiles({
    sandbox: params.sandbox,
    batchId,
    files: pendingFiles,
  });

  const okCount = steps.filter((step) => step.status === "ok").length;
  const note = stoppedBy ? STOP_NOTES[stoppedBy] : undefined;

  return {
    status: getBatchStatus(okCount, steps.length),
    elapsedMs: Date.now() - startedAt,
    steps: steps.map((step) => ({ ...step, ...savedFiles.get(step.id) })),
    ...(note ? { note } : {}),
  };
}

/** Tracing must never break the batch, so reporting errors are logged and dropped. */
function reportSafely(batchToolCallId: string, onToolCall: OnBatchToolCall) {
  return (call: Omit<InAppAgentBatchTracedCall, "batchToolCallId">) => {
    try {
      onToolCall({ batchToolCallId, ...call });
    } catch (error) {
      logger.warn("In-app agent batch could not trace a tool call", {
        error,
        batchToolCallId,
        stepId: call.stepId,
      });
    }
  };
}

function getBatchStatus(
  okCount: number,
  stepCount: number,
): InAppAgentBatchResult["status"] {
  if (okCount === stepCount) {
    return "completed";
  }

  return okCount === 0 ? "failed" : "partial";
}

async function runStep(params: {
  step: InAppAgentBatchStep;
  values: ReadonlyMap<string, unknown>;
  tools: Record<string, unknown>;
  context: unknown;
  deadline: number;
  onToolCall?: (
    call: Omit<InAppAgentBatchTracedCall, "batchToolCallId">,
  ) => void;
}): Promise<BatchStepValue> {
  const bareToolName = toBareToolName(params.step.tool);
  const registryToolName = getInAppAgentRegistryToolName(
    `langfuse_${bareToolName}`,
  );
  const tool = params.tools[`langfuse_${bareToolName}`];

  // getStepProblem has already rejected these before the batch started.
  if (!registryToolName || !hasCallableExecute(tool)) {
    throw new BatchStepError(
      `Tool "${bareToolName}" is not available in a batch.`,
    );
  }

  const args = resolveRefs(params.step.args, params.values);

  if (!isRecord(args)) {
    throw new BatchStepError("Step args must be an object.");
  }

  const call = async (callArgs: Record<string, unknown>, page?: number) => {
    const startTime = new Date();
    const trace = (result: { output?: unknown; error?: string }) =>
      params.onToolCall?.({
        stepId: params.step.id,
        ...(page !== undefined ? { page } : {}),
        toolName: `langfuse_${bareToolName}`,
        args: callArgs,
        startTime,
        endTime: new Date(),
        ...result,
      });

    try {
      const { raw, value } = await callTool({
        tool: tool as ExecutableTool,
        args: callArgs,
        context: params.context,
        deadline: params.deadline,
      });
      trace({ output: raw });
      return value;
    } catch (error) {
      // A call that never started (time limit already hit) is not traced.
      if (!(error instanceof BatchNotStartedError)) {
        trace({
          error: error instanceof Error ? error.message : String(error),
        });
      }
      throw error;
    }
  };

  if (!params.step.paginate) {
    return { value: await call(args) };
  }

  const data: unknown[] = [];
  let cursor = typeof args.cursor === "string" ? args.cursor : undefined;
  let pages = 0;
  let lastPage: Record<string, unknown> = {};

  while (pages < params.step.paginate.maxPages) {
    const page = await call(cursor ? { ...args, cursor } : args, pages + 1);

    if (!isRecord(page) || !Array.isArray(page.data)) {
      throw new BatchStepError(
        `Page ${pages + 1} of "${bareToolName}" has no data array.`,
      );
    }

    pages += 1;
    data.push(...page.data);
    lastPage = page;
    cursor =
      isRecord(page.meta) && typeof page.meta.cursor === "string"
        ? page.meta.cursor
        : undefined;

    if (!cursor) {
      break;
    }
  }

  const lastMeta = isRecord(lastPage.meta) ? lastPage.meta : {};

  return {
    value: {
      ...lastPage,
      data,
      meta: { ...lastMeta, pages, ...(cursor ? { cursor } : {}) },
    },
    pages,
    items: data.length,
    nextCursor: cursor,
  };
}

async function callTool(params: {
  tool: ExecutableTool;
  args: Record<string, unknown>;
  context: unknown;
  deadline: number;
}): Promise<{ raw: unknown; value: unknown }> {
  const remainingMs = params.deadline - Date.now();

  if (remainingMs <= 0) {
    throw new BatchNotStartedError(
      "Not started: the batch time limit was hit.",
    );
  }

  const parentSignal = getAbortSignal(params.context);

  if (parentSignal?.aborted) {
    throw new BatchCancelledError("The run was cancelled.");
  }

  const timeoutSignal = AbortSignal.timeout(remainingMs);
  const signal = parentSignal
    ? AbortSignal.any([parentSignal, timeoutSignal])
    : timeoutSignal;
  const context = isRecord(params.context)
    ? { ...params.context, abortSignal: signal }
    : { abortSignal: signal };

  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () =>
      reject(
        timeoutSignal.aborted
          ? new BatchTimeoutError(
              "Stopped: the batch time limit was hit during this call.",
            )
          : new BatchCancelledError("The run was cancelled."),
      );
    signal.addEventListener("abort", onAbort, { once: true });
  });

  try {
    const raw = await Promise.race([
      params.tool.execute(params.args, context),
      aborted,
    ]);
    return { raw, value: parseToolResult(raw) };
  } finally {
    if (onAbort) {
      signal.removeEventListener("abort", onAbort);
    }
  }
}

/** Unwraps an MCP `CallToolResult` into the JSON its text content carries. */
function parseToolResult(result: unknown): unknown {
  const failure = getToolFailureMessage(undefined, result);

  if (failure) {
    throw new BatchStepError(failure);
  }

  if (!isRecord(result) || !Array.isArray(result.content)) {
    return result;
  }

  const text = result.content
    .flatMap((part) =>
      isRecord(part) && part.type === "text" && typeof part.text === "string"
        ? [part.text]
        : [],
    )
    .join("");

  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function resolveRefs(
  value: unknown,
  values: ReadonlyMap<string, unknown>,
): unknown {
  if (isInAppAgentBatchRef(value)) {
    return resolveRef(value.$ref, values);
  }

  if (Array.isArray(value)) {
    return value.map((item) => resolveRefs(item, values));
  }

  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        resolveRefs(item, values),
      ]),
    );
  }

  return value;
}

function resolveRef(ref: string, values: ReadonlyMap<string, unknown>) {
  const [stepId, ...path] = ref.split(".");

  if (!stepId || !values.has(stepId)) {
    throw new BatchStepError(
      `Reference "${ref}" points to step "${stepId}", which has no result.`,
    );
  }

  let current: unknown = values.get(stepId);
  const walked = [stepId];

  for (const segment of path) {
    const next = getChild(current, segment);

    if (next === undefined) {
      throw new BatchStepError(
        `Reference "${ref}" did not resolve: "${walked.join(".")}" has no "${segment}" (it is ${describeValue(current)}).`,
      );
    }

    current = next;
    walked.push(segment);
  }

  return current;
}

function getChild(value: unknown, segment: string): unknown {
  if (Array.isArray(value)) {
    return /^\d+$/.test(segment) ? value[Number(segment)] : undefined;
  }

  return isRecord(value) ? value[segment] : undefined;
}

function describeValue(value: unknown): string {
  if (Array.isArray(value)) {
    return `an array of ${value.length}; use a numeric index`;
  }

  if (isRecord(value)) {
    return `an object with keys ${Object.keys(value).slice(0, 12).join(", ")}`;
  }

  return `a ${value === null ? "null" : typeof value} value`;
}

function buildPreview(value: unknown): string {
  const sample =
    isRecord(value) && Array.isArray(value.data)
      ? { ...value, data: value.data.slice(0, PREVIEW_ITEMS) }
      : value;
  const serialized = safeStringify(sample);

  return serialized.length <= PREVIEW_MAX_CHARS
    ? serialized
    : `${serialized.slice(0, PREVIEW_MAX_CHARS)}…`;
}

async function writeResultFiles(params: {
  sandbox: InAppAgentSandbox;
  batchId: string;
  files: { stepId: string; value: unknown }[];
}): Promise<Map<string, { file: string } | { error: string }>> {
  const saved = new Map<string, { file: string } | { error: string }>();

  for (const { stepId, value } of params.files) {
    const path = `/workspace/batch/${params.batchId}/${stepId}.json`;
    try {
      await params.sandbox.write({
        path,
        content: JSON.stringify(value, null, 2),
      });
      saved.set(stepId, { file: path });
    } catch (error) {
      logger.warn("In-app agent batch could not save a step result", {
        error,
        stepId,
      });
      saved.set(stepId, {
        error:
          "The full result could not be saved to the sandbox; only the preview is available.",
      });
    }
  }

  return saved;
}

function getAbortSignal(context: unknown): AbortSignal | undefined {
  return isRecord(context) && context.abortSignal instanceof AbortSignal
    ? context.abortSignal
    : undefined;
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return String(value);
  }
}

function toFileSegment(value: string) {
  return value.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
}
