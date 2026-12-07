import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  byteLength,
  preview,
  zeroUsage,
  type AgentAdapter,
  type AgentTrace,
  type McpCall,
  type ModelTurn,
  type TimedEvent,
  type TokenUsage,
} from "./types.ts";

const run = promisify(execFile);
const MCP_SERVER_NAME = "langfuse";
const MCP_PREFIX = `mcp__${MCP_SERVER_NAME}__`;

function usageOf(u: any): TokenUsage {
  return {
    input: u?.input_tokens ?? 0,
    output: u?.output_tokens ?? 0,
    cacheRead: u?.cache_read_input_tokens ?? 0,
    cacheWrite: u?.cache_creation_input_tokens ?? 0,
  };
}

function toolResultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c: any) => (c?.type === "text" ? c.text : JSON.stringify(c)))
      .join("\n");
  }
  return content == null ? "" : JSON.stringify(content);
}

/**
 * Claude Code in print mode with stream-json output. Only the Langfuse MCP
 * server is configured (--strict-mcp-config), all built-in tools are removed
 * (--tools ""), and the MCP server's tools are pre-approved.
 */
export const claudeCode: AgentAdapter = {
  id: "claude-code",
  defaultModel: "claude-sonnet-5-5",
  binary: "claude",

  command(inv) {
    const mcpConfig = {
      mcpServers: {
        [MCP_SERVER_NAME]: {
          type: "http",
          url: inv.mcpUrl,
          headers: { Authorization: inv.mcpAuthorization },
        },
      },
    };
    return {
      cmd: "claude",
      args: [
        "-p",
        "--output-format",
        "stream-json",
        "--verbose",
        "--model",
        inv.model,
        "--strict-mcp-config",
        "--mcp-config",
        JSON.stringify(mcpConfig),
        "--tools",
        "",
        "--allowedTools",
        `mcp__${MCP_SERVER_NAME}`,
        "--setting-sources",
        "",
        "--no-session-persistence",
      ],
      env: {
        // Load MCP tool schemas up front instead of behind a search tool,
        // which is a built-in and therefore disabled here.
        ENABLE_TOOL_SEARCH: "false",
        CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
        DISABLE_AUTOUPDATER: "1",
      },
      stdin: inv.prompt,
    };
  },

  parse(events, startedAt, endedAt): AgentTrace {
    const turns: ModelTurn[] = [];
    const turnById = new Map<string, ModelTurn>();
    const calls = new Map<string, McpCall>();
    const order: string[] = [];
    const nonMcp: string[] = [];
    let model: string | undefined;
    let lastBoundary = startedAt;
    let result: any;

    for (const { t, data: ev } of events) {
      if (ev?.type === "system" && ev.subtype === "init") {
        model = ev.model ?? model;
        lastBoundary = t;
      } else if (ev?.type === "assistant" && ev.message) {
        const msg = ev.message;
        const id: string = msg.id ?? `turn-${turns.length}`;
        let turn = turnById.get(id);
        if (!turn) {
          turn = {
            index: turns.length,
            model: msg.model,
            startMs: lastBoundary,
            endMs: t,
            usage: zeroUsage(),
            text: "",
            toolCallIds: [],
          };
          turns.push(turn);
          turnById.set(id, turn);
        }
        turn.endMs = t;
        // Every event of one message repeats the cumulative usage; keep the latest.
        if (msg.usage) turn.usage = usageOf(msg.usage);
        for (const block of msg.content ?? []) {
          if (block.type === "text") turn.text += block.text;
          if (block.type === "tool_use") {
            turn.toolCallIds.push(block.id);
            if (
              typeof block.name === "string" &&
              block.name.startsWith(MCP_PREFIX)
            ) {
              calls.set(block.id, {
                id: block.id,
                tool: block.name.slice(MCP_PREFIX.length),
                args: block.input,
                ok: true,
                responseBytes: 0,
                responsePreview: "",
                startMs: t,
                endMs: t,
              });
              order.push(block.id);
            } else {
              nonMcp.push(String(block.name));
            }
          }
        }
      } else if (ev?.type === "user" && Array.isArray(ev.message?.content)) {
        for (const block of ev.message.content) {
          if (block.type !== "tool_result") continue;
          const call = calls.get(block.tool_use_id);
          if (!call) continue;
          const text = toolResultText(block.content);
          call.endMs = t;
          call.responseBytes = byteLength(text);
          call.responsePreview = preview(text);
          if (block.is_error) {
            call.ok = false;
            call.error = text.slice(0, 500);
          }
        }
        lastBoundary = t;
      } else if (ev?.type === "result") {
        result = ev;
      }
    }

    const summed = turns.reduce(
      (acc, x) => ({
        input: acc.input + x.usage.input,
        output: acc.output + x.usage.output,
        cacheRead: acc.cacheRead + x.usage.cacheRead,
        cacheWrite: acc.cacheWrite + x.usage.cacheWrite,
      }),
      zeroUsage(),
    );
    const finalText =
      typeof result?.result === "string"
        ? result.result
        : (turns.at(-1)?.text ?? "");
    return {
      model: model ?? turns[0]?.model,
      turns,
      mcpCalls: order.map((id) => calls.get(id)!),
      nonMcpToolCalls: nonMcp,
      finalText,
      usage: result?.usage ? usageOf(result.usage) : summed,
      cliCostUsd:
        typeof result?.total_cost_usd === "number"
          ? result.total_cost_usd
          : undefined,
      turnsSource:
        typeof result?.num_turns === "number" ? "reported" : "estimated",
      numTurns:
        typeof result?.num_turns === "number" ? result.num_turns : turns.length,
      error: !result
        ? `no result event (ended ${Math.round((endedAt - startedAt) / 1000)}s after start)`
        : result.is_error
          ? `${result.subtype ?? "error"}: ${String(result.result ?? "").slice(0, 300)}`
          : undefined,
    };
  },

  async authStatus() {
    if (process.env.ANTHROPIC_API_KEY)
      return { ok: true, detail: "ANTHROPIC_API_KEY set" };
    try {
      const { stdout } = await run("claude", ["auth", "status"], {
        timeout: 20_000,
      });
      const status = JSON.parse(stdout);
      return status.loggedIn
        ? { ok: true, detail: `logged in (${status.authMethod})` }
        : {
            ok: false,
            detail: "not logged in; run `claude` once or set ANTHROPIC_API_KEY",
          };
    } catch (err) {
      return {
        ok: false,
        detail: `claude auth status failed: ${String(err).slice(0, 200)}`,
      };
    }
  },
};
