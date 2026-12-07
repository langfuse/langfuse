import type { AgentId } from "../../config/flags.ts";

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export const zeroUsage = (): TokenUsage => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
});

/** One event line from the agent CLI, stamped with the time it arrived. */
export interface TimedEvent {
  t: number;
  data: any;
}

/** One model request/response round. */
export interface ModelTurn {
  index: number;
  model?: string;
  startMs: number;
  endMs: number;
  usage: TokenUsage;
  /** Text the model produced in this turn (may be empty for pure tool-call turns). */
  text: string;
  toolCallIds: string[];
}

export interface McpCall {
  id: string;
  /** MCP tool name without the client's server prefix. */
  tool: string;
  args: unknown;
  ok: boolean;
  error?: string;
  responseBytes: number;
  /** Truncated response for telemetry and transcripts. */
  responsePreview: string;
  startMs: number;
  endMs: number;
}

export interface AgentTrace {
  model?: string;
  turns: ModelTurn[];
  mcpCalls: McpCall[];
  /** Tool calls the agent attempted outside the MCP server (should be none). */
  nonMcpToolCalls: string[];
  finalText: string;
  usage: TokenUsage;
  /** USD as reported by the CLI, when it reports one. */
  cliCostUsd?: number;
  /** "reported" when the CLI reports turns, "estimated" when derived from events. */
  turnsSource: "reported" | "estimated";
  numTurns: number;
  error?: string;
}

interface AgentInvocation {
  prompt: string;
  model: string;
  mcpUrl: string;
  /** Value of the Authorization header for the MCP server. */
  mcpAuthorization: string;
  workdir: string;
}

export interface CommandSpec {
  cmd: string;
  args: string[];
  env: Record<string, string>;
  /** Written to stdin, then stdin is closed. */
  stdin?: string;
}

export interface AgentAdapter {
  id: AgentId;
  defaultModel: string;
  /** Binary name, for `--version` and doctor. */
  binary: string;
  command(inv: AgentInvocation): CommandSpec;
  parse(events: TimedEvent[], startedAt: number, endedAt: number): AgentTrace;
  /** Cheap check that the CLI is logged in or has an API key. */
  authStatus(): Promise<{ ok: boolean; detail: string }>;
}

const PREVIEW_BYTES = 4000;

export function preview(text: string): string {
  return text.length > PREVIEW_BYTES
    ? `${text.slice(0, PREVIEW_BYTES)}… [truncated]`
    : text;
}

export function byteLength(text: string): number {
  return Buffer.byteLength(text, "utf8");
}
