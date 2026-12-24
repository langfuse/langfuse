import { prisma } from "../../../src/db";
import {
  buildEvalExecutionData,
  createTrace,
  createObservation,
  createTracesCh,
  createObservationsCh,
  createEventsCh,
  LangfuseInternalTraceEnvironment,
  type TraceRecordInsertType,
  type ObservationRecordInsertType,
} from "../../../src/server";
import { assembleTranscript } from "../../../src/server/transcript/transcript";
import { orderObservations } from "../../../src/server/transcript/ordering";
import type { TranscriptObservation } from "../../../src/server/transcript/types";
import type { JsonNested } from "../../../src/utils/zod";
import { observationToEvent, traceToEvent } from "./event-mirror";
import {
  type ScenarioContext,
  type ScenarioDefinition,
  SeedError,
} from "./types";
import { countRows, sessionLink, traceLink } from "./verify";
import { utcDayStartMs } from "./rng";

const SUPPORT_PROMPT =
  "You are the order support agent. Look orders up before you answer.";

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
  /** Threads from one assembler pass over all of the session's observations. */
  threadCount: number;
};

/** Multi-trace sessions whose turns replay earlier ones, for session transcripts. */
const REPLAY_SESSIONS: ReplaySession[] = [
  // Every turn continues the main thread; the sub-agent adds a second.
  { shape: "full-replay", replay: "full", threadCount: 2 },
  // Without the resent tool steps each turn starts its own thread, plus the sub-agent's.
  { shape: "final-only-replay", replay: "final-only", threadCount: 4 },
];

type PlannedObservation = {
  id: string;
  traceId: string;
  parentId: string | null;
  type: "SPAN" | "AGENT" | "GENERATION";
  name: string;
  startTime: number;
  endTime: number;
  input?: JsonNested;
  output?: JsonNested;
};

/** One turn's observations, and the history the next turn replays. */
const planReplayTurn = (
  session: ReplaySession,
  turnIndex: number,
  traceId: string,
  timestamp: number,
  history: JsonNested[],
): { planned: PlannedObservation[]; history: JsonNested[] } => {
  const turn = REPLAY_TURNS[turnIndex]!;
  const system = { role: "system", content: SUPPORT_PROMPT };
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
  const at = (start: number, end: number) => ({
    traceId,
    startTime: timestamp + start,
    endTime: timestamp + end,
  });
  const rootId = `${traceId}-root`;
  const researchId = `${traceId}-research`;
  const research: PlannedObservation[] =
    turnIndex === 1
      ? [
          {
            id: researchId,
            parentId: rootId,
            type: "AGENT",
            name: "policy-researcher",
            ...at(2500, 3500),
          },
          {
            id: `${researchId}-generation`,
            parentId: researchId,
            type: "GENERATION",
            name: "policy-researcher",
            ...at(2600, 3400),
            input: [
              { role: "system", content: SUB_AGENT.system },
              { role: "user", content: SUB_AGENT.question },
            ],
            output: { role: "assistant", content: SUB_AGENT.answer },
          },
        ]
      : [];
  return {
    planned: [
      {
        id: rootId,
        parentId: null,
        type: "SPAN",
        name: "support-turn",
        ...at(0, 6000),
      },
      {
        id: `${traceId}-tool-call`,
        parentId: rootId,
        type: "GENERATION",
        name: "support-agent",
        ...at(1000, 2000),
        input: [system, ...history, user],
        output: toolCall,
      },
      ...research,
      {
        id: `${traceId}-answer`,
        parentId: rootId,
        type: "GENERATION",
        name: "support-agent",
        ...at(4000, 5000),
        input: [system, ...history, user, toolCall, toolResult],
        output: answer,
      },
    ],
    history:
      session.replay === "full"
        ? [...history, user, toolCall, toolResult, answer]
        : [...history, user, answer],
  };
};

const toObservationRecord = (
  ctx: ScenarioContext,
  writtenAt: number,
  p: PlannedObservation,
): ObservationRecordInsertType => {
  const isGeneration = p.type === "GENERATION";
  return createObservation({
    id: p.id,
    trace_id: p.traceId,
    project_id: ctx.projectId,
    environment: ctx.environment,
    type: p.type,
    parent_observation_id: p.parentId,
    name: p.name,
    start_time: p.startTime,
    end_time: p.endTime,
    completion_start_time: isGeneration ? p.startTime + 200 : null,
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
    created_at: writtenAt,
    updated_at: writtenAt,
    event_ts: writtenAt,
  });
};

const toTranscriptRow = (p: PlannedObservation): TranscriptObservation => ({
  id: p.id,
  traceId: p.traceId,
  parentObservationId: p.parentId,
  type: p.type,
  name: p.name,
  startTime: new Date(p.startTime),
  endTime: new Date(p.endTime),
  input: p.input ?? null,
  output: p.output ?? null,
  metadata: {},
});

/** Assembles the session transcript once; fails unless it has `threadCount` threads. */
const checkReplayTranscript = (
  sessionId: string,
  threadCount: number,
  rows: TranscriptObservation[],
) => {
  const threads = assembleTranscript(orderObservations(rows))?.threads ?? [];
  if (threads.length !== threadCount) {
    throw new SeedError(
      `${sessionId}: expected ${threadCount} session threads, got ${threads.length}`,
    );
  }
  return {
    threads: threads.length,
    // Evaluators read each thread's history and current turn as one list.
    evaluatorMessages: threads.reduce(
      (total, { conversationHistory, currentTurn }) =>
        total + conversationHistory.length + currentTurn.messages.length,
      0,
    ),
  };
};

/** One replay session's rows, with its transcript checked before anything is written. */
const buildReplaySession = (
  ctx: ScenarioContext,
  session: ReplaySession,
  sessionStart: number,
  writtenAt: number,
) => {
  const sessionId = `${ctx.idPrefix}-${session.shape}`;
  const traces: TraceRecordInsertType[] = [];
  const planned: PlannedObservation[] = [];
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
        created_at: writtenAt,
        updated_at: writtenAt,
        event_ts: writtenAt,
      }),
    );
    const next = planReplayTurn(
      session,
      turnIndex,
      traceId,
      timestamp,
      history,
    );
    planned.push(...next.planned);
    history = next.history;
  }
  return {
    sessionId,
    traces,
    observations: planned.map((p) => toObservationRecord(ctx, writtenAt, p)),
    transcript: checkReplayTranscript(
      sessionId,
      session.threadCount,
      planned.map(toTranscriptRow),
    ),
  };
};

/**
 * A session test run's judge trace. Judge traces never join the evaluated
 * session; only `target_session_id` links this one to it.
 */
const buildSessionJudgeTrace = (
  ctx: ScenarioContext,
  sessionId: string,
  timestamp: number,
  writtenAt: number,
) => {
  const traceId = `${ctx.idPrefix}-session-judge`;
  const environment = LangfuseInternalTraceEnvironment.LLMJudge;
  const { executionMetadata } = buildEvalExecutionData({
    type: "TEST",
    targetTraceId: null,
    targetObservationId: null,
    targetSessionId: sessionId,
  });
  const input = [
    {
      role: "user",
      content: "Rate how well the support agent resolved this session.",
    },
  ];
  const output = {
    score: 1,
    reasoning: "The agent looked the order up and confirmed the redirect.",
  };
  const trace = createTrace({
    id: traceId,
    project_id: ctx.projectId,
    environment,
    session_id: null,
    timestamp,
    name: "Test evaluator",
    user_id: null,
    release: null,
    version: null,
    tags: [],
    public: false,
    bookmarked: false,
    metadata: { scenario: "session-threads", ...executionMetadata },
    input: JSON.stringify(input),
    output: JSON.stringify(output),
    created_at: writtenAt,
    updated_at: writtenAt,
    event_ts: writtenAt,
  });
  const observation: ObservationRecordInsertType = {
    ...toObservationRecord(ctx, writtenAt, {
      id: `${traceId}-generation`,
      traceId,
      parentId: null,
      type: "GENERATION",
      name: "Test evaluator",
      startTime: timestamp,
      endTime: timestamp + 2000,
      input,
      output,
    }),
    environment,
  };
  return { trace, observation };
};

export const sessionThreadsScenario: ScenarioDefinition = {
  name: "session-threads",
  description:
    "Session header fixtures: single-thread traces, multi-thread traces, and both in one session. Plus three-trace replay sessions for session transcripts: full replay (tool steps resent) and final-only replay (tool steps left out), and a session test run's judge trace that links to the full-replay session. Verifies thread counts before writing.",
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
    const sessionStart = utcDayStartMs() - 30 * 60 * 1000;
    const replaySessions = REPLAY_SESSIONS.map((session) =>
      buildReplaySession(ctx, session, sessionStart, startedAt),
    );
    const sessionIds = [
      ...sessions.map(({ shape }) => `${ctx.idPrefix}-${shape}`),
      ...replaySessions.map(({ sessionId }) => sessionId),
    ];
    const traces: TraceRecordInsertType[] = [];
    const observations: ObservationRecordInsertType[] = [];
    const threadCounts: Record<string, number> = {};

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

    const judgeTimestamp = sessionStart + REPLAY_TURNS.length * 60_000;
    const judge = buildSessionJudgeTrace(
      ctx,
      replaySessions[0]!.sessionId,
      judgeTimestamp,
      startedAt,
    );
    traces.push(
      ...replaySessions.flatMap((session) => session.traces),
      judge.trace,
    );
    observations.push(
      ...replaySessions.flatMap((session) => session.observations),
      judge.observation,
    );

    const events = [];
    if (params["v4"]) {
      events.push(...traces.map(traceToEvent));
      for (const observation of observations) {
        const trace = traces.find(({ id }) => id === observation.trace_id)!;
        events.push(observationToEvent(observation, trace));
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
    }
    ctx.log(
      `Verified visible threads per trace: ${JSON.stringify(threadCounts)}`,
    );
    ctx.log(
      `Verified threads per replay session: ${JSON.stringify(
        Object.fromEntries(
          replaySessions.map(({ sessionId, transcript }) => [
            sessionId,
            transcript,
          ]),
        ),
      )}`,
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
      links: [
        ...sessionIds.map((id) => sessionLink(ctx, id)),
        traceLink(ctx, judge.trace.id, judgeTimestamp),
      ],
      dryRun: ctx.dryRun,
      durationMs: Date.now() - startedAt,
    };
  },
};
