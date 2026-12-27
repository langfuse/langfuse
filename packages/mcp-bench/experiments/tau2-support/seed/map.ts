import { createHash } from "node:crypto";
import type { SeedContext } from "../../../src/experiment/types.ts";
import type {
  ScoreSpec,
  SeedPayload,
  SpanSpec,
} from "../../../src/seed/otlp.ts";
import {
  actionReward,
  agentLlmCalls,
  agentToolCalls,
  dbReward,
  parseTau2Time,
  reward,
  sessionId,
} from "./facts.ts";
import type { Conversation, Message } from "./types.ts";

const TRACE_NAME = "support-conversation";
const GENERATION_NAME = "agent-llm-call";
const ENVIRONMENT = "tau2-bench";

function hex(input: string, chars: number): string {
  return createHash("sha256").update(input).digest("hex").slice(0, chars);
}

/** Deterministic ids: re-seeding the same conversation writes the same rows. */
function traceIdFor(simId: string): string {
  return hex(`tau2-support:trace:${simId}`, 32);
}
function spanIdFor(simId: string, part: string): string {
  return hex(`tau2-support:span:${simId}:${part}`, 16);
}

const json = (v: unknown) => JSON.stringify(v);

function compactMessage(m: Message) {
  return {
    role: m.role,
    ...(m.content != null ? { content: m.content } : {}),
    ...(m.tool_calls?.length
      ? {
          tool_calls: m.tool_calls.map((t) => ({
            id: t.id,
            name: t.name,
            arguments: t.arguments ?? {},
            requestor: t.requestor ?? "assistant",
          })),
        }
      : {}),
    ...(m.role === "tool"
      ? { tool_call_id: m.id, error: m.error === true }
      : {}),
  };
}

/**
 * Map one tau2 conversation to spans and scores:
 *  - root span = the trace `support-conversation` (agent type), whole message list as input
 *  - one generation per agent message that has token usage (model, tokens, cost)
 *  - one tool observation per agent tool call (arguments in, result out, ERROR on failure)
 *  - scores reward, db_check, action_checks from reward_info
 * Simulated-user turns are only part of the trace input/output, never observations.
 */
function mapConversation(
  c: Conversation,
  shiftMs: number,
): { spans: SpanSpec[]; scores: ScoreSpec[] } {
  const { sim } = c;
  const traceId = traceIdFor(sim.id);
  const rootId = spanIdFor(sim.id, "root");
  const t = (s: string | null | undefined, fallback: number) =>
    (s ? parseTau2Time(s) : fallback) + shiftMs;
  const startMs = parseTau2Time(sim.start_time) + shiftMs;
  const endMs = parseTau2Time(sim.end_time) + shiftMs;
  const msgTime = sim.messages.map((m) =>
    t(m.timestamp, parseTau2Time(sim.start_time)),
  );

  const lastAssistant = [...sim.messages]
    .reverse()
    .find((m) => m.role === "assistant");
  const metadata = {
    domain: c.domain,
    agent_model: c.agentModel,
    user_model: c.userModel,
    task_id: sim.task_id,
    trial: sim.trial,
    termination_reason: sim.termination_reason,
    tau2_simulation_id: sim.id,
    agent_cost_usd: sim.agent_cost ?? 0,
    user_cost_usd: sim.user_cost ?? 0,
    message_count: sim.messages.length,
    source_file: c.sourceFile,
  };
  const input = json(sim.messages.map(compactMessage));
  const output = json({
    termination_reason: sim.termination_reason,
    final_agent_message: lastAssistant?.content ?? null,
  });

  const spans: SpanSpec[] = [
    {
      traceId,
      spanId: rootId,
      name: TRACE_NAME,
      startMs,
      endMs,
      attributes: {
        "langfuse.trace.name": TRACE_NAME,
        "langfuse.observation.type": "agent",
        "langfuse.environment": ENVIRONMENT,
        "session.id": sessionId(c),
        "langfuse.trace.tags": [c.domain, c.agentModel],
        "langfuse.trace.metadata": json(metadata),
        "langfuse.observation.metadata": json(metadata),
        "langfuse.trace.input": input,
        "langfuse.trace.output": output,
        "langfuse.observation.input": input,
        "langfuse.observation.output": output,
      },
    },
  ];

  for (const g of agentLlmCalls(c)) {
    const m = sim.messages[g.messageIndex]!;
    const prevIndex = Math.max(0, g.messageIndex - 1);
    // Context since the previous agent message: what this call reacted to.
    let from = g.messageIndex - 1;
    while (from > 0 && sim.messages[from]!.role !== "assistant") from--;
    const context = sim.messages
      .slice(from + 1, g.messageIndex)
      .map(compactMessage);
    spans.push({
      traceId,
      spanId: spanIdFor(sim.id, `gen:${g.messageIndex}`),
      parentSpanId: rootId,
      name: GENERATION_NAME,
      startMs: Math.min(msgTime[prevIndex]!, msgTime[g.messageIndex]!),
      endMs: msgTime[g.messageIndex]!,
      attributes: {
        "langfuse.observation.type": "generation",
        "langfuse.environment": ENVIRONMENT,
        "langfuse.observation.model.name": c.agentModel,
        "langfuse.observation.usage_details": json({
          input: g.promptTokens,
          output: g.completionTokens,
          total: g.promptTokens + g.completionTokens,
        }),
        "langfuse.observation.cost_details": json({ total: g.cost }),
        "langfuse.observation.input": json(context),
        "langfuse.observation.output": json(compactMessage(m)),
        "langfuse.observation.metadata": json({
          turn_idx: m.turn_idx ?? g.messageIndex,
        }),
      },
    });
  }

  // Calls from one agent message share its time; 1 ms apart keeps their order.
  const callsPerMessage = new Map<number, number>();
  for (const call of agentToolCalls(c)) {
    const k = callsPerMessage.get(call.messageIndex) ?? 0;
    callsPerMessage.set(call.messageIndex, k + 1);
    const start = msgTime[call.messageIndex]! + k;
    const end =
      call.resultIndex !== undefined ? msgTime[call.resultIndex]! : start;
    spans.push({
      traceId,
      spanId: spanIdFor(sim.id, `tool:${call.callId}`),
      parentSpanId: rootId,
      name: call.name,
      startMs: start,
      endMs: Math.max(start, end),
      attributes: {
        "langfuse.observation.type": "tool",
        "langfuse.environment": ENVIRONMENT,
        "langfuse.observation.input": json(call.args),
        "langfuse.observation.output": call.result,
        "langfuse.observation.metadata": json({ tool_call_id: call.callId }),
        ...(call.error
          ? {
              "langfuse.observation.level": "ERROR",
              "langfuse.observation.status_message": call.result.slice(0, 500),
            }
          : {}),
      },
    });
  }

  const scores: ScoreSpec[] = [];
  const addScore = (name: string, value: number | undefined) => {
    if (value === undefined) return;
    scores.push({
      id: `tau2-${sim.id}-${name}`,
      traceId,
      name,
      value,
      environment: ENVIRONMENT,
      timestampMs: endMs,
    });
  };
  addScore("reward", reward(c));
  addScore("db_check", dbReward(c));
  addScore("action_checks", actionReward(c));

  return { spans, scores };
}

export function buildSeedPayload(
  conversations: Conversation[],
  ctx: SeedContext,
): SeedPayload {
  if (conversations.length === 0) throw new Error("Empty cohort");
  let minStart = Infinity;
  let maxEnd = -Infinity;
  for (const c of conversations) {
    minStart = Math.min(minStart, parseTau2Time(c.sim.start_time));
    maxEnd = Math.max(maxEnd, parseTau2Time(c.sim.end_time));
    for (const m of c.sim.messages) {
      if (m.timestamp) maxEnd = Math.max(maxEnd, parseTau2Time(m.timestamp));
    }
  }
  const shiftMs = ctx.anchor.getTime() - maxEnd;
  const spans: SpanSpec[] = [];
  const scores: ScoreSpec[] = [];
  for (const c of conversations) {
    const mapped = mapConversation(c, shiftMs);
    spans.push(...mapped.spans);
    scores.push(...mapped.scores);
  }
  const observationsByType: Record<string, number> = {};
  for (const s of spans) {
    const type = String(s.attributes["langfuse.observation.type"] ?? "span");
    observationsByType[type] = (observationsByType[type] ?? 0) + 1;
  }
  return {
    spans,
    scores,
    expected: {
      traces: conversations.length,
      observations: spans.length,
      scores: scores.length,
      observationsByType,
    },
    // From the spans themselves, so tool calls spaced after their message stay inside.
    window: {
      fromMs: spans.reduce(
        (m, s) => Math.min(m, s.startMs),
        minStart + shiftMs,
      ),
      toMs: spans.reduce((m, s) => Math.max(m, s.endMs), maxEnd + shiftMs),
    },
  };
}
