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
} from "./types.ts";

const run = promisify(execFile);
const MCP_SERVER_NAME = "langfuse";

const tomlString = (s: string) => JSON.stringify(s);

/** Features that give Codex tools beyond the configured MCP server. */
const DISABLED_FEATURES = [
  "shell_tool",
  "apps",
  "plugins",
  "browser_use",
  "browser_use_external",
  "computer_use",
  "in_app_browser",
  "image_generation",
  "skill_search",
  "multi_agent",
];

function mcpResultText(result: any): string {
  if (!result) return "";
  if (Array.isArray(result.content)) {
    return result.content
      .map((c: any) => (c?.type === "text" ? c.text : JSON.stringify(c)))
      .join("\n");
  }
  if (result.structured_content !== undefined)
    return JSON.stringify(result.structured_content);
  return typeof result === "string" ? result : JSON.stringify(result);
}

/**
 * Codex `exec --json`. User config is ignored (so only the Langfuse MCP server
 * exists), the sandbox is read-only, and shell, web search and other built-in
 * tools are disabled. No reasoning effort is passed, so the model default applies.
 */
export const codex: AgentAdapter = {
  id: "codex",
  defaultModel: "gpt-6.2-sol",
  binary: "codex",

  command(inv) {
    const config = [
      `mcp_servers.${MCP_SERVER_NAME}.url=${tomlString(inv.mcpUrl)}`,
      `mcp_servers.${MCP_SERVER_NAME}.http_headers={ Authorization = ${tomlString(inv.mcpAuthorization)} }`,
      `mcp_servers.${MCP_SERVER_NAME}.tool_timeout_sec=120`,
      `approval_policy="never"`,
      `web_search="disabled"`,
    ];
    return {
      cmd: "codex",
      args: [
        "exec",
        "--json",
        "--ephemeral",
        "--skip-git-repo-check",
        "--ignore-user-config",
        "--ignore-rules",
        "--sandbox",
        "read-only",
        "--model",
        inv.model,
        "--cd",
        inv.workdir,
        ...DISABLED_FEATURES.flatMap((f) => ["--disable", f]),
        ...config.flatMap((c) => ["-c", c]),
        "-",
      ],
      env: (process.env.OPENAI_API_KEY
        ? { CODEX_API_KEY: process.env.OPENAI_API_KEY }
        : {}) as Record<string, string>,
      stdin: inv.prompt,
    };
  },

  parse(events, startedAt, endedAt): AgentTrace {
    const calls = new Map<string, McpCall>();
    const order: string[] = [];
    const nonMcp: string[] = [];
    const messages: string[] = [];
    const usage = zeroUsage();
    let sawTurnCompleted = false;
    let error: string | undefined;
    // Model rounds are not reported; a new round starts whenever the agent acts
    // again after receiving a tool result.
    const roundStarts: number[] = [startedAt];
    let toolResultPending = false;

    for (const { t, data: ev } of events) {
      const item = ev?.item;
      if (ev?.type === "item.started" && item) {
        if (toolResultPending) {
          roundStarts.push(t);
          toolResultPending = false;
        }
        if (item.type === "mcp_tool_call") {
          calls.set(item.id, {
            id: item.id,
            tool: String(item.tool ?? ""),
            args: item.arguments,
            ok: true,
            responseBytes: 0,
            responsePreview: "",
            startMs: t,
            endMs: t,
          });
          order.push(item.id);
        }
      } else if (ev?.type === "item.completed" && item) {
        if (item.type === "mcp_tool_call") {
          let call = calls.get(item.id);
          if (!call) {
            call = {
              id: item.id,
              tool: String(item.tool ?? ""),
              args: item.arguments,
              ok: true,
              responseBytes: 0,
              responsePreview: "",
              startMs: t,
              endMs: t,
            };
            calls.set(item.id, call);
            order.push(item.id);
          }
          const text = item.error
            ? String(item.error.message ?? JSON.stringify(item.error))
            : mcpResultText(item.result);
          call.endMs = t;
          call.responseBytes = byteLength(text);
          call.responsePreview = preview(text);
          if (item.error || item.status === "failed" || item.result?.is_error) {
            call.ok = false;
            call.error = text.slice(0, 500);
          }
          if (item.server && item.server !== MCP_SERVER_NAME)
            nonMcp.push(`${item.server}:${item.tool}`);
          toolResultPending = true;
        } else if (item.type === "agent_message") {
          messages.push(String(item.text ?? ""));
        } else if (
          item.type === "command_execution" ||
          item.type === "web_search" ||
          item.type === "file_change"
        ) {
          nonMcp.push(item.type);
          toolResultPending = true;
        }
      } else if (ev?.type === "turn.completed") {
        sawTurnCompleted = true;
        const u = ev.usage ?? {};
        const cached = u.cached_input_tokens ?? 0;
        usage.input += Math.max(0, (u.input_tokens ?? 0) - cached);
        usage.cacheRead += cached;
        usage.cacheWrite += u.cache_write_input_tokens ?? 0;
        usage.output += u.output_tokens ?? 0;
      } else if (ev?.type === "turn.failed" || ev?.type === "error") {
        error = String(
          ev.error?.message ?? ev.message ?? JSON.stringify(ev),
        ).slice(0, 300);
      }
    }

    const turns: ModelTurn[] = roundStarts.map((start, i) => ({
      index: i,
      startMs: start,
      endMs: roundStarts[i + 1] ?? endedAt,
      // Codex reports usage per user turn only; it is attributed to the last round.
      usage: i === roundStarts.length - 1 ? { ...usage } : zeroUsage(),
      text: i === roundStarts.length - 1 ? (messages.at(-1) ?? "") : "",
      toolCallIds: order.filter((id) => {
        const c = calls.get(id)!;
        return (
          c.startMs >= start && c.startMs < (roundStarts[i + 1] ?? Infinity)
        );
      }),
    }));

    return {
      turns,
      mcpCalls: order.map((id) => calls.get(id)!),
      nonMcpToolCalls: nonMcp,
      finalText: messages.at(-1) ?? "",
      usage,
      turnsSource: "estimated",
      numTurns: turns.length,
      error:
        error ?? (sawTurnCompleted ? undefined : "no turn.completed event"),
    };
  },

  async authStatus() {
    if (process.env.OPENAI_API_KEY || process.env.CODEX_API_KEY) {
      return { ok: true, detail: "OPENAI_API_KEY/CODEX_API_KEY set" };
    }
    try {
      const { stdout, stderr } = await run("codex", ["login", "status"], {
        timeout: 20_000,
      });
      const text = `${stdout}${stderr}`.trim();
      return /logged in/i.test(text) && !/not logged in/i.test(text)
        ? { ok: true, detail: text.split("\n")[0]! }
        : {
            ok: false,
            detail:
              text || "not logged in; run `codex login` or set OPENAI_API_KEY",
          };
    } catch (err) {
      return {
        ok: false,
        detail: `codex login status failed: ${String(err).slice(0, 200)}`,
      };
    }
  },
};
