import {
  getMcpAppResourceUri,
  toInAppAgentMcpAppToolResult,
  toModelVisibleMcpToolResult,
  type InAppAgentMcpAppResult,
  type InAppAgentMcpAppServer,
} from "@langfuse/shared/in-app-agent";
import { toAiSdkToolModelOutput } from "@langfuse/shared/in-app-agent/server/toolResults";
import { getToolCallId, hasCallableExecute } from "./tools";

type McpToolWithMeta = {
  execute: (input: unknown, context: unknown) => Promise<unknown>;
  toModelOutput?: (output: unknown) => unknown;
  mcp?: { _meta?: unknown };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { then?: unknown }).then === "function";

const toVisibleModelOutput = (output: unknown) =>
  toAiSdkToolModelOutput(toModelVisibleMcpToolResult(output));

/** `silent` is the sandbox wrapper's own argument, not the server tool's. */
const withoutSilent = (input: Record<string, unknown>) => {
  const { silent: _silent, ...rest } = input;
  return rest;
};

/**
 * MCP Apps support for one server's (prefixed) toolset.
 *
 * - Every tool's model output drops the result's `_meta`: MCP Apps servers put
 *   data meant only for the app there, and hosts keep it from the model.
 * - Tools whose definition points at a `ui://` resource report each
 *   successful call, with its input and full result, to `onAppResult`. The
 *   worker persists that as a render-only event for the drawer.
 *
 * Mutates the tools like `withOptionalSilentMcpOutput`, which wraps them
 * next: MCPClient may build them with another `@mastra/core` instance, so
 * copies could lose behaviour.
 */
export function withMcpAppToolResults<TTool>(params: {
  tools: Record<string, TTool>;
  server: InAppAgentMcpAppServer | null;
  /** Prefix `prefixToolsetTools` added, e.g. `langfuse_`. */
  toolNamePrefix: string;
  onAppResult?: (app: InAppAgentMcpAppResult) => void;
}): Record<string, TTool> {
  for (const [toolName, tool] of Object.entries(params.tools)) {
    if (!hasCallableExecute(tool)) {
      continue;
    }

    const mcpTool = tool as unknown as McpToolWithMeta;
    const previousToModelOutput = mcpTool.toModelOutput;
    mcpTool.toModelOutput = (output) => {
      const modelOutput = previousToModelOutput
        ? previousToModelOutput(output)
        : output;
      // A tool's own toModelOutput may be async; Mastra awaits either.
      return isPromiseLike(modelOutput)
        ? Promise.resolve(modelOutput).then(toVisibleModelOutput)
        : toVisibleModelOutput(modelOutput);
    };

    const resourceUri = getMcpAppResourceUri(mcpTool.mcp?._meta);
    const { server, onAppResult } = params;
    if (!resourceUri || !server || !onAppResult) {
      continue;
    }

    const execute = mcpTool.execute.bind(mcpTool);
    const serverToolName = toolName.startsWith(params.toolNamePrefix)
      ? toolName.slice(params.toolNamePrefix.length)
      : toolName;

    mcpTool.execute = async (input, context) => {
      const output = await execute(input, context);
      const toolCallId = getToolCallId(context);
      const result = toInAppAgentMcpAppToolResult(output);

      // A failed call still renders: views show the error and can retry.
      if (toolCallId && result) {
        onAppResult({
          toolCallId,
          toolName,
          server,
          serverToolName,
          resourceUri,
          toolInput: isRecord(input) ? withoutSilent(input) : {},
          result,
        });
      }

      return output;
    };
  }

  return params.tools;
}
