import { prisma } from "../../../src/db";
import {
  createTrace,
  createObservation,
  createTracesCh,
  createObservationsCh,
  createEventsCh,
  type TraceRecordInsertType,
  type ObservationRecordInsertType,
} from "../../../src/server";
import { assembleTranscript } from "../../../src/server/transcript/transcript";
import { orderObservations } from "../../../src/server/transcript/ordering";
import type { TranscriptObservation } from "../../../src/server/transcript/types";
import type { JsonNested } from "../../../src/utils/zod";
import { observationToEvent, traceToEvent } from "./event-mirror";
import { type ScenarioDefinition, SeedError } from "./types";
import { countRows, sessionLink } from "./verify";
import { utcDayStartMs } from "./rng";

const SUPPORT_PROMPT =
  "You are the order support agent. Look orders up before you answer.";
const ESCALATION_PROMPT =
  "You are the escalation agent. Confirm every change you make to an order.";

/** One trace per turn: a tool call, its result, then the final answer. */
const REPLAY_TURNS = [
  {
    name: "Check order status",
    question: "Where is order 1042?",
    tool: { name: "lookup_order", arguments: { order_id: "1042" } },
    result: "Order 1042 shipped on Monday; estimated delivery Friday.",
    answer: "Order 1042 shipped on Monday and should arrive on Friday.",
  },
  {
    name: "Ask about redirecting the order",
    question: "Can I have it delivered to my office instead?",
    tool: { name: "get_shipping_policy", arguments: { topic: "redirect" } },
    result: "A shipped order can be redirected once, for a $5 fee.",
    answer: "Yes. A shipped order can be redirected once, for a $5 fee.",
  },
  {
    name: "Redirect the order",
    question: "Please redirect it to 5 Market Street.",
    tool: {
      name: "redirect_order",
      arguments: { order_id: "1042", address: "5 Market Street" },
    },
    result: "Redirect confirmed; estimated delivery Saturday.",
    answer:
      "Done. Order 1042 now goes to 5 Market Street and should arrive on Saturday.",
  },
];

/** Consulted in the second turn under its own AGENT span; starts its own thread. */
const SUB_AGENT = {
  system: "You research shipping policy for the support agent.",
  question: "Can a shipped order be redirected, and what does it cost?",
  answer: "Carriers allow one redirect of a shipped order; the fee is $5.",
};

type ReplaySession = {
  shape: string;
  /** What each turn resends of the earlier turns. */
  replay: "full" | "final-only";
  subAgent?: boolean;
  /** The last turn runs under a different system prompt. */
  changedSystemPrompt?: boolean;
  /** Root spans carry no session id in v4, so a session read sees their children as roots. */
  untaggedRoot?: boolean;
  /** Threads from one assembler pass over all of the session's tagged observations. */
  threadCount: number;
};

/** Multi-trace sessions whose turns replay earlier ones, for session transcripts. */
const REPLAY_SESSIONS: ReplaySession[] = [
  { shape: "full-replay", replay: "full", subAgent: true, threadCount: 2 },
  {
    shape: "final-only-replay",
    replay: "final-only",
    subAgent: true,
    threadCount: 4,
  },
  {
    shape: "changed-system-prompt",
    replay: "full",
    changedSystemPrompt: true,
    threadCount: 1,
  },
  {
    shape: "untagged-root",
    replay: "full",
    subAgent: true,
    untaggedRoot: true,
    threadCount: 2,
  },
];

type PlannedObservation = {
  id: string;
  parentId: string | null;
  type: "SPAN" | "AGENT" | "GENERATION";
  name: string;
  /** Offsets from the trace timestamp, in ms. */
  start: number;
  end: number;
  input?: JsonNested;
  output?: JsonNested;
};

export const sessionThreadsScenario: ScenarioDefinition = {
  name: "session-threads",
  description:
    "Session header fixtures: single-thread traces, multi-thread traces, and both in one session. Plus three-trace replay sessions for session transcripts: full replay, final-only replay, a changed system prompt, and root spans without a session id (v4). Verifies thread counts before writing.",
  supportsV4: true,
  flags: [
    {
      flag: "v4",
      type: "boolean",
      default: true,
      description: "mirror observations into v4 events tables",
    },
  ],
  run: async (ctx, params) => {
    const startedAt = Date.now();
    const sessions = [
      {
        shape: "single",
        traces: [
          { name: "Answer order status question", threadCount: 1 },
          { name: "Confirm delivery date", threadCount: 1 },
        ],
      },
      {
        shape: "multiple",
        traces: [
          { name: "Compare travel options", threadCount: 2 },
          { name: "Build weekend itinerary", threadCount: 3 },
        ],
      },
      {
        shape: "mixed",
        traces: [
          { name: "Triage billing issue", threadCount: 1 },
          { name: "Investigate duplicate charge", threadCount: 2 },
          { name: "Explain refund policy", threadCount: 1 },
          { name: "Resolve billing dispute", threadCount: 3 },
        ],
      },
    ];
    const replaySessionIds = REPLAY_SESSIONS.map(
      ({ shape }) => `${ctx.idPrefix}-${shape}`,
    );
    const sessionIds = [
      ...sessions.map(({ shape }) => `${ctx.idPrefix}-${shape}`),
      ...replaySessionIds,
    ];
    const traces: TraceRecordInsertType[] = [];
    const observations: ObservationRecordInsertType[] = [];
    const threadCounts: Record<string, number> = {};
    const sessionStart = utcDayStartMs() - 30 * 60 * 1000;

    for (const [sessionIndex, session] of sessions.entries()) {
      const sessionId = sessionIds[sessionIndex]!;
      for (const [
        traceIndex,
        { name, threadCount },
      ] of session.traces.entries()) {
        const traceId = `${sessionId}-trace-${traceIndex + 1}`;
        const timestamp = sessionStart + traceIndex * 60_000;
        const trace = createTrace({
          id: traceId,
          project_id: ctx.projectId,
          environment: ctx.environment,
          session_id: sessionId,
          timestamp,
          name,
          user_id: `user-${ctx.idPrefix}`,
          release: null,
          version: null,
          tags: ["seed", "session-threads", session.shape],
          public: false,
          bookmarked: false,
          metadata: {
            scenario: "session-threads",
            threads: String(threadCount),
          },
          input: null,
          output: null,
          created_at: startedAt,
          updated_at: startedAt,
          event_ts: startedAt,
        });
        traces.push(trace);

        // No replayed history: each generation starts an independent thread.
        // Root generations keep every thread visible when nested ones are hidden.
        const generations = Array.from({ length: threadCount }, (_, index) => {
          const input = [
            {
              role: "user",
              content: `For ${traceId}, independently summarize topic ${index + 1}.`,
            },
          ];
          const output = [
            {
              role: "assistant",
              content: `Topic ${index + 1}: this is conversation ${index + 1} of ${threadCount} in this trace.`,
            },
          ];
          const startTime = timestamp + index * 2000;
          const name = `independent-conversation-${index + 1}`;
          const observation = createObservation({
            id: `${traceId}-generation-${index + 1}`,
            trace_id: traceId,
            project_id: ctx.projectId,
            environment: ctx.environment,
            type: "GENERATION",
            parent_observation_id: null,
            name,
            start_time: startTime,
            end_time: startTime + 1000,
            completion_start_time: startTime + 200,
            level: "DEFAULT",
            status_message: null,
            version: null,
            input: JSON.stringify(input),
            output: JSON.stringify(output),
            metadata: { scenario: "session-threads" },
            provided_model_name: "gpt-5.4",
            internal_model_id: null,
            model_parameters: "{}",
            provided_usage_details: {},
            usage_details: {},
            provided_cost_details: {},
            cost_details: {},
            total_cost: null,
            prompt_id: null,
            prompt_name: null,
            prompt_version: null,
            created_at: startedAt,
            updated_at: startedAt,
            event_ts: startedAt,
          });
          observations.push(observation);
          return {
            id: observation.id,
            traceId,
            parentObservationId: null,
            type: "GENERATION" as const,
            name,
            startTime: new Date(startTime),
            endTime: new Date(startTime + 1000),
            input,
            output,
            metadata: {},
          };
        });
        const transcript = assembleTranscript(orderObservations(generations));
        const visibleThreads = transcript?.threads.filter(
          ({ currentTurn }) => currentTurn.nestingLevel === 0,
        );
        if (visibleThreads?.length !== threadCount) {
          throw new SeedError(
            `${traceId}: expected ${threadCount} visible threads, got ${visibleThreads?.length ?? 0}`,
          );
        }
        threadCounts[traceId] = visibleThreads.length;
      }
    }

    const untaggedIds = new Set<string>();
    const replayTranscripts: Record<
      string,
      { threads: number; evaluatorMessages: number }
    > = {};
    for (const [sessionIndex, session] of REPLAY_SESSIONS.entries()) {
      const sessionId = replaySessionIds[sessionIndex]!;
      // What a session read returns: every row tagged with the session.
      const sessionRows: TranscriptObservation[] = [];
      let history: JsonNested[] = [];
      for (const [turnIndex, turn] of REPLAY_TURNS.entries()) {
        const traceId = `${sessionId}-trace-${turnIndex + 1}`;
        const timestamp = sessionStart + turnIndex * 60_000;
        traces.push(
          createTrace({
            id: traceId,
            project_id: ctx.projectId,
            environment: ctx.environment,
            session_id: sessionId,
            timestamp,
            name: turn.name,
            user_id: `user-${ctx.idPrefix}`,
            release: null,
            version: null,
            tags: ["seed", "session-threads", session.shape],
            public: false,
            bookmarked: false,
            metadata: { scenario: "session-threads", replay: session.replay },
            input: turn.question,
            output: turn.answer,
            created_at: startedAt,
            updated_at: startedAt,
            event_ts: startedAt,
          }),
        );

        const isLastTurn = turnIndex === REPLAY_TURNS.length - 1;
        const system = {
          role: "system",
          content:
            session.changedSystemPrompt && isLastTurn
              ? ESCALATION_PROMPT
              : SUPPORT_PROMPT,
        };
        const user = { role: "user", content: turn.question };
        const callId = `call-${turnIndex + 1}`;
        const toolCall = {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: callId,
              type: "function",
              function: {
                name: turn.tool.name,
                arguments: JSON.stringify(turn.tool.arguments),
              },
            },
          ],
        };
        const toolResult = {
          role: "tool",
          tool_call_id: callId,
          content: turn.result,
        };
        const answer = { role: "assistant", content: turn.answer };
        const rootId = `${traceId}-root`;
        const researchId = `${traceId}-research`;
        const planned: PlannedObservation[] = [
          {
            id: rootId,
            parentId: null,
            type: "SPAN",
            name: "support-turn",
            start: 0,
            end: 6000,
          },
          {
            id: `${traceId}-tool-call`,
            parentId: rootId,
            type: "GENERATION",
            name: "support-agent",
            start: 1000,
            end: 2000,
            input: [system, ...history, user],
            output: toolCall,
          },
          ...(session.subAgent && turnIndex === 1
            ? ([
                {
                  id: researchId,
                  parentId: rootId,
                  type: "AGENT",
                  name: "policy-researcher",
                  start: 2500,
                  end: 3500,
                },
                {
                  id: `${researchId}-generation`,
                  parentId: researchId,
                  type: "GENERATION",
                  name: "policy-researcher",
                  start: 2600,
                  end: 3400,
                  input: [
                    { role: "system", content: SUB_AGENT.system },
                    { role: "user", content: SUB_AGENT.question },
                  ],
                  output: { role: "assistant", content: SUB_AGENT.answer },
                },
              ] satisfies PlannedObservation[])
            : []),
          {
            id: `${traceId}-answer`,
            parentId: rootId,
            type: "GENERATION",
            name: "support-agent",
            start: 4000,
            end: 5000,
            input: [system, ...history, user, toolCall, toolResult],
            output: answer,
          },
        ];
        history =
          session.replay === "full"
            ? [...history, user, toolCall, toolResult, answer]
            : [...history, user, answer];

        for (const p of planned) {
          const isGeneration = p.type === "GENERATION";
          const observation = createObservation({
            id: p.id,
            trace_id: traceId,
            project_id: ctx.projectId,
            environment: ctx.environment,
            type: p.type,
            parent_observation_id: p.parentId,
            name: p.name,
            start_time: timestamp + p.start,
            end_time: timestamp + p.end,
            completion_start_time: isGeneration
              ? timestamp + p.start + 200
              : null,
            level: "DEFAULT",
            status_message: null,
            version: null,
            input: p.input === undefined ? null : JSON.stringify(p.input),
            output: p.output === undefined ? null : JSON.stringify(p.output),
            metadata: { scenario: "session-threads" },
            provided_model_name: isGeneration ? "gpt-5.4" : null,
            internal_model_id: null,
            model_parameters: "{}",
            provided_usage_details: {},
            usage_details: {},
            provided_cost_details: {},
            cost_details: {},
            total_cost: null,
            prompt_id: null,
            prompt_name: null,
            prompt_version: null,
            created_at: startedAt,
            updated_at: startedAt,
            event_ts: startedAt,
          });
          observations.push(observation);
          if (session.untaggedRoot && p.parentId === null) {
            untaggedIds.add(p.id);
            continue;
          }
          sessionRows.push({
            id: p.id,
            traceId,
            parentObservationId: p.parentId,
            type: p.type,
            name: p.name,
            startTime: new Date(timestamp + p.start),
            endTime: new Date(timestamp + p.end),
            input: p.input ?? null,
            output: p.output ?? null,
            metadata: {},
          });
        }
      }

      const transcript = assembleTranscript(orderObservations(sessionRows));
      const threads = transcript?.threads ?? [];
      if (threads.length !== session.threadCount) {
        throw new SeedError(
          `${sessionId}: expected ${session.threadCount} session threads, got ${threads.length}`,
        );
      }
      replayTranscripts[sessionId] = {
        threads: threads.length,
        // Evaluators read each thread's history and current turn as one list.
        evaluatorMessages: threads.reduce(
          (total, { conversationHistory, currentTurn }) =>
            total + conversationHistory.length + currentTurn.messages.length,
          0,
        ),
      };
    }

    const events = [];
    if (params["v4"]) {
      events.push(...traces.map(traceToEvent));
      for (const observation of observations) {
        const trace = traces.find(({ id }) => id === observation.trace_id)!;
        const event = observationToEvent(observation, trace);
        // v3 keeps the session on the trace; only v4 rows can leave a span out.
        events.push(
          untaggedIds.has(observation.id)
            ? { ...event, session_id: null }
            : event,
        );
      }
    }
    const verified: Record<string, number> = {};
    if (!ctx.dryRun) {
      // Session detail routes also require the Postgres session row.
      for (const sessionId of sessionIds) {
        await prisma.traceSession.upsert({
          where: { id_projectId: { id: sessionId, projectId: ctx.projectId } },
          update: {},
          create: {
            id: sessionId,
            projectId: ctx.projectId,
            environment: ctx.environment,
            createdAt: new Date(sessionStart),
          },
        });
      }
      await createTracesCh(traces);
      await createObservationsCh(observations);
      if (events.length > 0) await createEventsCh(events);
      for (const [table, expected, column] of [
        ["traces", traces.length, "id"],
        ["observations", observations.length, "id"],
        ["events_full", events.length, "span_id"],
      ] as const) {
        if (table === "events_full" && !params["v4"]) continue;
        const actual = await countRows(
          table,
          `project_id = {projectId: String} AND ${table === "traces" ? "id" : "trace_id"} IN {traceIds: Array(String)}`,
          { projectId: ctx.projectId, traceIds: traces.map(({ id }) => id) },
          `uniqExact(${column})`,
        );
        verified[table] = actual;
        if (actual < expected) {
          throw new SeedError(
            `${table}: expected ${expected} rows, got ${actual}`,
          );
        }
      }
      if (params["v4"]) {
        // Every seeded trace has a session, so only untagged root spans lack one.
        const withoutSession = await countRows(
          "events_full",
          `project_id = {projectId: String} AND trace_id IN {traceIds: Array(String)} AND session_id = ''`,
          { projectId: ctx.projectId, traceIds: traces.map(({ id }) => id) },
          "uniqExact(span_id)",
        );
        verified["events_full_without_session"] = withoutSession;
        if (withoutSession !== untaggedIds.size) {
          throw new SeedError(
            `events_full: expected ${untaggedIds.size} rows without a session, got ${withoutSession}`,
          );
        }
      }
    }
    ctx.log(
      `Verified visible threads per trace: ${JSON.stringify(threadCounts)}`,
    );
    ctx.log(
      `Verified threads per replay session: ${JSON.stringify(replayTranscripts)}`,
    );
    return {
      scenario: "session-threads",
      target: "clickhouse",
      params,
      projectId: ctx.projectId,
      environment: ctx.environment,
      traceIds: traces.map(({ id }) => id),
      sessionIds,
      counts: {
        sessions: sessionIds.length,
        traces: traces.length,
        observations: observations.length,
        events: events.length,
      },
      verified,
      links: sessionIds.map((id) => sessionLink(ctx, id)),
      dryRun: ctx.dryRun,
      durationMs: Date.now() - startedAt,
    };
  },
};
