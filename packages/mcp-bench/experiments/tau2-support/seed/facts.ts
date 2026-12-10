import type { Conversation, Message } from "./types.ts";

/**
 * Derived views over a raw tau2 conversation, shared by the seed mapping and
 * the question answers so both read the source data the same way.
 */

export interface AgentToolCall {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  /** Tool result content (string as exported by tau2). */
  result: string;
  error: boolean;
  /** Index of the assistant message that issued the call. */
  messageIndex: number;
  resultIndex: number | undefined;
}

export interface AgentLlmCall {
  messageIndex: number;
  promptTokens: number;
  completionTokens: number;
  cost: number;
}

/** Tool calls issued by the agent (not the simulated user's device tools), in order. */
export function agentToolCalls(c: Conversation): AgentToolCall[] {
  const msgs = c.sim.messages;
  const results = new Map<string, { m: Message; i: number }>();
  msgs.forEach((m, i) => {
    if (m.role === "tool" && m.id) results.set(m.id, { m, i });
  });
  const out: AgentToolCall[] = [];
  msgs.forEach((m, i) => {
    if (m.role !== "assistant" || !m.tool_calls) return;
    for (const call of m.tool_calls) {
      if (call.requestor && call.requestor !== "assistant") continue;
      const r = results.get(call.id);
      out.push({
        callId: call.id,
        name: call.name,
        args: call.arguments ?? {},
        result: r?.m.content ?? "",
        error: r?.m.error === true,
        messageIndex: i,
        resultIndex: r?.i,
      });
    }
  });
  return out;
}

/** Agent messages that came from an LLM call (they carry token usage). */
export function agentLlmCalls(c: Conversation): AgentLlmCall[] {
  const out: AgentLlmCall[] = [];
  c.sim.messages.forEach((m, i) => {
    if (m.role === "assistant" && m.usage) {
      out.push({
        messageIndex: i,
        promptTokens: m.usage.prompt_tokens,
        completionTokens: m.usage.completion_tokens,
        cost: m.cost ?? 0,
      });
    }
  });
  return out;
}

export function agentCost(c: Conversation): number {
  return agentLlmCalls(c).reduce((sum, g) => sum + g.cost, 0);
}

export function reward(c: Conversation): number | undefined {
  return c.sim.reward_info?.reward;
}

export function dbReward(c: Conversation): number | undefined {
  return c.sim.reward_info?.db_check?.db_reward;
}

/** Fraction of expected agent actions matched, or undefined when tau2 checked none. */
export function actionReward(c: Conversation): number | undefined {
  const checks = c.sim.reward_info?.action_checks;
  if (!checks || checks.length === 0) return undefined;
  return checks.reduce((s, a) => s + (a.action_reward ?? 0), 0) / checks.length;
}

export function sessionId(c: Conversation): string {
  return `${c.agentModel}/${c.domain}/task-${c.sim.task_id}`;
}

/** tau2 writes naive ISO timestamps; they are UTC. */
export function parseTau2Time(s: string): number {
  return Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(s) ? s : `${s}Z`);
}

export function round(n: number, digits = 6): number {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
}

export function mean(xs: number[]): number {
  return xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
}

export function groupBy<T>(
  xs: readonly T[],
  key: (x: T) => string,
): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const x of xs) {
    const k = key(x);
    let list = m.get(k);
    if (!list) m.set(k, (list = []));
    list.push(x);
  }
  return m;
}
