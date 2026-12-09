import { prisma } from "../../../src/db";
import {
  createEventsCh,
  createObservation,
  createObservationsCh,
  createTrace,
  createTracesCh,
  type EventRecordInsertType,
  type ObservationRecordInsertType,
  type TraceRecordInsertType,
} from "../../../src/server";
import { observationToEvent, traceToEvent } from "./event-mirror";
import { generationUsageCost } from "./payload";
import { jitter, utcDayStartMs } from "./rng";
import {
  chunk,
  type ScenarioContext,
  type ScenarioDefinition,
  SeedError,
  type SeedSummary,
} from "./types";
import {
  countRows,
  escapeLike,
  sessionLink,
  traceLink,
  tracesListLink,
} from "./verify";

/**
 * Multi-agent project for an agent node graph.
 *
 * Identity is split on purpose. Planner, Researcher, Coder and Reviewer set
 * `gen_ai.agent.name` and the form OTEL ingestion stores,
 * `attributes.gen_ai.agent.name`. Support and Triage set `langfuse.agent.name`
 * and leave the gen_ai keys empty. A view that wants every agent OR-merges
 * the keys. Only AGENT spans carry them; generations and tools do not.
 */

const GEN_AI_AGENT_NAME = "gen_ai.agent.name";
const STORED_GEN_AI_AGENT_NAME = "attributes.gen_ai.agent.name";
const LANGFUSE_AGENT_NAME = "langfuse.agent.name";

const USERS = [
  "tenant-a17",
  "tenant-b04",
  "tenant-c22",
  "tenant-d08",
  "tenant-e31",
  "tenant-f19",
  "tenant-g55",
] as const;

type AgentKey =
  | "planner"
  | "researcher"
  | "coder"
  | "reviewer"
  | "support"
  | "triage";

type AgentDef = {
  name: string;
  framework: string;
  identity: "gen_ai" | "langfuse";
  model: string;
  tool: string;
  provider: string;
};

const AGENTS: Record<AgentKey, AgentDef> = {
  planner: {
    name: "Planner",
    framework: "langgraph",
    identity: "gen_ai",
    model: "gpt-5.4",
    tool: "write_plan",
    provider: "openai",
  },
  researcher: {
    name: "Researcher",
    framework: "openai-agents",
    identity: "gen_ai",
    model: "gpt-5.4",
    tool: "web_search",
    provider: "openai",
  },
  coder: {
    name: "Coder",
    framework: "google-adk",
    identity: "gen_ai",
    model: "gemini-2.5-pro",
    tool: "run_tests",
    provider: "google",
  },
  reviewer: {
    name: "Reviewer",
    framework: "pydantic-ai",
    identity: "gen_ai",
    model: "gpt-5.4-mini",
    tool: "read_diff",
    provider: "openai",
  },
  support: {
    name: "Support",
    framework: "langfuse-sdk",
    identity: "langfuse",
    model: "gpt-5.4-mini",
    tool: "lookup_account",
    provider: "openai",
  },
  triage: {
    name: "Triage",
    framework: "crewai",
    identity: "langfuse",
    model: "claude-haiku-4-5",
    tool: "classify_ticket",
    provider: "anthropic",
  },
};

const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "gpt-5.4": { input: 2.5e-6, output: 1.5e-5 },
  "gpt-5.4-mini": { input: 2.5e-7, output: 2e-6 },
  "claude-haiku-4-5": { input: 1e-6, output: 5e-6 },
  "gemini-2.5-pro": { input: 1.25e-6, output: 1e-5 },
};

type ShapeNode = {
  key: string;
  parent: string | null;
  agent: AgentKey;
  /** Sibling agents start together so the graph shows a fan-out. */
  parallel?: boolean;
};

const SHAPES: { name: string; nodes: ShapeNode[] }[] = [
  {
    name: "answer-account-question",
    nodes: [{ key: "support", parent: null, agent: "support" }],
  },
  {
    name: "triage-inbound-ticket",
    nodes: [
      { key: "support", parent: null, agent: "support" },
      { key: "triage", parent: "support", agent: "triage" },
    ],
  },
  {
    name: "plan-research-brief",
    nodes: [
      { key: "support", parent: null, agent: "support" },
      { key: "planner", parent: "support", agent: "planner" },
      { key: "researcher", parent: "planner", agent: "researcher" },
    ],
  },
  {
    name: "implement-and-review",
    nodes: [
      { key: "planner", parent: null, agent: "planner" },
      {
        key: "researcher",
        parent: "planner",
        agent: "researcher",
        parallel: true,
      },
      { key: "coder", parent: "planner", agent: "coder", parallel: true },
      { key: "reviewer", parent: "coder", agent: "reviewer" },
    ],
  },
  {
    name: "review-change",
    nodes: [
      { key: "coder", parent: null, agent: "coder" },
      { key: "reviewer", parent: "coder", agent: "reviewer" },
    ],
  },
  {
    name: "ship-cited-change",
    nodes: [
      { key: "planner", parent: null, agent: "planner" },
      { key: "researcher", parent: "planner", agent: "researcher" },
      { key: "coder", parent: "researcher", agent: "coder" },
      { key: "reviewer", parent: "coder", agent: "reviewer" },
      {
        key: "researcher-followup",
        parent: "reviewer",
        agent: "researcher",
      },
    ],
  },
];

const EMPTY_USAGE = {
  provided_usage_details: {},
  usage_details: {},
  provided_cost_details: {},
  cost_details: {},
  total_cost: null,
};

type LaidOut = {
  key: string;
  parent: string | null;
  agent: AgentKey;
  start: number;
  end: number;
  genStart: number;
  genEnd: number;
  toolStart: number;
  toolEnd: number;
  toolError: boolean;
  modelError: boolean;
};

const layoutShape = (
  nodes: ShapeNode[],
  seed: number,
  traceIndex: number,
): LaidOut[] => {
  const byParent = new Map<string | null, ShapeNode[]>();
  for (const node of nodes) {
    const children = byParent.get(node.parent) ?? [];
    children.push(node);
    byParent.set(node.parent, children);
  }
  const order = new Map(nodes.map((node, index) => [node.key, index]));
  const slowKey = nodes[nodes.length - 1].key;
  const slowGeneration = traceIndex % 17 === 3;
  const slowTool = traceIndex % 19 === 7;
  const toolError = traceIndex % 9 === 0;
  const modelError = traceIndex % 18 === 0;
  const laidOut: LaidOut[] = [];

  const walk = (node: ShapeNode, start: number): number => {
    const salt = traceIndex * 50 + (order.get(node.key) ?? 0);
    const generationMs =
      slowGeneration && node.key === slowKey
        ? 45_000
        : 450 + jitter(seed, salt * 4 + 1, 2_200);
    const toolMs =
      slowTool && node.key === nodes[0].key
        ? 30_000
        : 70 + jitter(seed, salt * 4 + 2, 640);
    const genStart = start + 40;
    const genEnd = genStart + generationMs;
    const toolStart = genEnd + 25;
    const toolEnd = toolStart + toolMs;
    const children = byParent.get(node.key) ?? [];
    let childrenEnd = toolEnd;
    if (children.length > 0 && children.every((child) => child.parallel)) {
      for (const [index, child] of children.entries()) {
        childrenEnd = Math.max(childrenEnd, walk(child, toolEnd + index * 25));
      }
    } else {
      let cursor = toolEnd;
      for (const child of children) {
        cursor = walk(child, cursor + 40);
        childrenEnd = cursor;
      }
    }
    const end = childrenEnd + 35;
    laidOut.push({
      key: node.key,
      parent: node.parent,
      agent: node.agent,
      start,
      end,
      genStart,
      genEnd,
      toolStart,
      toolEnd,
      toolError: toolError && node.key === slowKey,
      modelError: modelError && node.key === slowKey,
    });
    return end;
  };

  for (const root of byParent.get(null) ?? []) walk(root, 0);
  return laidOut;
};

const agentMetadata = (agent: AgentDef): Record<string, string> => {
  const metadata: Record<string, string> = {
    scenario: "views-agents-demo",
    framework: agent.framework,
  };
  if (agent.identity === "gen_ai") {
    metadata[GEN_AI_AGENT_NAME] = agent.name;
    metadata[STORED_GEN_AI_AGENT_NAME] = agent.name;
    metadata["attributes.gen_ai.operation.name"] = "invoke_agent";
    metadata["attributes.gen_ai.provider.name"] = agent.provider;
    return metadata;
  }
  metadata[LANGFUSE_AGENT_NAME] = agent.name;
  return metadata;
};

const diurnalHour = (seed: number, traceIndex: number): number => {
  const bucket = jitter(seed, traceIndex * 7 + 1, 99);
  return bucket < 15 ? bucket % 7 : 7 + (bucket % 16);
};

type SessionRow = { id: string; start: number; environment: string };

type Fixture = {
  traces: TraceRecordInsertType[];
  observations: ObservationRecordInsertType[];
  events: EventRecordInsertType[];
  sessions: SessionRow[];
  heroTraceId: string;
  heroTimestamp: number;
  heroSessionId: string | null;
  counts: Record<string, number>;
};

const buildFixture = (
  ctx: ScenarioContext,
  days: number,
  tracesPerDay: number,
  withV4: boolean,
): Fixture => {
  const writtenAt = Date.now();
  const dayStartToday = utcDayStartMs();
  const traces: TraceRecordInsertType[] = [];
  const observations: ObservationRecordInsertType[] = [];
  const sessions = new Map<string, SessionRow>();
  let heroTraceId = "";
  let heroTimestamp = dayStartToday;
  let heroSessionId: string | null = null;
  let heroIsFallback = true;
  let generations = 0;
  let tools = 0;
  let errors = 0;
  let slowGenerations = 0;
  let slowTools = 0;
  const agentNames = new Set<string>();
  const genAiNames = new Set<string>();
  const langfuseNames = new Set<string>();
  const userIds = new Set<string>();

  for (let day = 1; day <= days; day++) {
    const dayStart = dayStartToday - day * 86_400_000;
    for (let index = 0; index < tracesPerDay; index++) {
      const traceIndex = (day - 1) * tracesPerDay + index;
      const shape = SHAPES[traceIndex % SHAPES.length];
      const userId = USERS[traceIndex % USERS.length];
      const hour = diurnalHour(ctx.seed, traceIndex);
      const timestamp =
        dayStart +
        hour * 3_600_000 +
        jitter(ctx.seed, traceIndex * 13 + 2, 3_599_000);
      const traceId = `${ctx.idPrefix}-d${day}-t${index}`;
      const sessionless = traceIndex % 5 === 4;
      const sessionId = sessionless
        ? null
        : `${ctx.idPrefix}-sess-${userId}-d${day}`;
      if (sessionId) {
        const existing = sessions.get(sessionId);
        if (!existing || timestamp < existing.start) {
          sessions.set(sessionId, {
            id: sessionId,
            start: timestamp,
            environment: ctx.environment,
          });
        }
      }
      userIds.add(userId);
      const nodes = layoutShape(shape.nodes, ctx.seed, traceIndex);
      const rootAgent = AGENTS[shape.nodes[0].agent];
      const costScale = traceIndex % 23 === 0 ? 12 : 1;

      const trace = createTrace({
        id: traceId,
        project_id: ctx.projectId,
        environment: ctx.environment,
        session_id: sessionId,
        timestamp,
        name: shape.name,
        user_id: userId,
        release: "2026.12.1",
        version: "2026.12.1",
        tags: ["seed", "views-agents-demo", rootAgent.framework],
        public: false,
        bookmarked: false,
        metadata: {
          scenario: "views-agents-demo",
          shape: shape.name,
          framework: rootAgent.framework,
        },
        input: JSON.stringify({
          task: shape.name,
          tenant: userId,
        }),
        output: JSON.stringify({
          status: traceIndex % 9 === 0 ? "failed" : "ok",
          task: shape.name,
        }),
        created_at: writtenAt,
        updated_at: writtenAt,
        event_ts: writtenAt,
      });
      traces.push(trace);

      const richTrace = traceIndex % SHAPES.length === SHAPES.length - 1;
      if (!heroTraceId || (richTrace && heroIsFallback)) {
        heroTraceId = traceId;
        heroTimestamp = timestamp;
        heroSessionId = sessionId;
        heroIsFallback = !richTrace;
      }

      for (const node of nodes) {
        const agent = AGENTS[node.agent];
        agentNames.add(agent.name);
        if (agent.identity === "gen_ai") genAiNames.add(agent.name);
        else langfuseNames.add(agent.name);
        const agentId = `${traceId}-${node.key}`;
        const parentId = node.parent ? `${traceId}-${node.parent}` : null;
        const usageIn =
          (200 +
            jitter(
              ctx.seed,
              traceIndex * 50 + nodes.indexOf(node) + 3,
              3_500,
            )) *
          costScale;
        const usageOut =
          (80 +
            jitter(
              ctx.seed,
              traceIndex * 50 + nodes.indexOf(node) + 4,
              1_200,
            )) *
          costScale;
        const agentFailed = node.toolError;
        if (agentFailed) errors += 1;
        if (node.modelError) errors += 1;
        if (node.toolError) errors += 1;
        if (node.genEnd - node.genStart >= 40_000) slowGenerations += 1;
        if (node.toolEnd - node.toolStart >= 25_000) slowTools += 1;
        generations += 1;
        tools += 1;

        observations.push(
          createObservation({
            id: agentId,
            trace_id: traceId,
            project_id: ctx.projectId,
            environment: ctx.environment,
            type: "AGENT",
            parent_observation_id: parentId,
            name: agent.name,
            start_time: timestamp + node.start,
            end_time: timestamp + node.end,
            completion_start_time: null,
            level: agentFailed ? "ERROR" : "DEFAULT",
            status_message: agentFailed ? "Tool call failed" : null,
            version: null,
            input: JSON.stringify({
              task: shape.name,
              tenant: userId,
              step: node.key,
            }),
            output: JSON.stringify({
              status: agentFailed ? "failed" : "ok",
              agent: agent.name,
            }),
            metadata: agentMetadata(agent),
            provided_model_name: null,
            internal_model_id: null,
            model_parameters: "{}",
            ...EMPTY_USAGE,
            prompt_id: null,
            prompt_name: null,
            prompt_version: null,
            created_at: writtenAt,
            updated_at: writtenAt,
            event_ts: writtenAt,
          }),
          createObservation({
            id: `${agentId}-gen`,
            trace_id: traceId,
            project_id: ctx.projectId,
            environment: ctx.environment,
            type: "GENERATION",
            parent_observation_id: agentId,
            name: `${agent.name} completion`,
            start_time: timestamp + node.genStart,
            end_time: timestamp + node.genEnd,
            completion_start_time:
              timestamp +
              node.genStart +
              Math.min(280, node.genEnd - node.genStart),
            level: node.modelError ? "ERROR" : "DEFAULT",
            status_message: node.modelError ? "Model request timed out" : null,
            version: null,
            input: JSON.stringify({
              messages: [
                {
                  role: "system",
                  content: `You are the ${agent.name} agent (${agent.framework}).`,
                },
                {
                  role: "user",
                  content: `${shape.name} for ${userId}`,
                },
              ],
            }),
            output: JSON.stringify({
              role: "assistant",
              content: node.modelError
                ? ""
                : `${agent.name} proposed the next step for ${shape.name}.`,
              tool_calls: [{ name: agent.tool }],
            }),
            metadata: {
              scenario: "views-agents-demo",
              framework: agent.framework,
            },
            provided_model_name: agent.model,
            internal_model_id: null,
            model_parameters: JSON.stringify({ temperature: 0.2 }),
            ...generationUsageCost(
              usageIn,
              usageOut,
              MODEL_PRICES[agent.model] ?? {
                input: 2.5e-6,
                output: 1.5e-5,
              },
            ),
            prompt_id: null,
            prompt_name: null,
            prompt_version: null,
            created_at: writtenAt,
            updated_at: writtenAt,
            event_ts: writtenAt,
          }),
          createObservation({
            id: `${agentId}-tool`,
            trace_id: traceId,
            project_id: ctx.projectId,
            environment: ctx.environment,
            type: "TOOL",
            parent_observation_id: agentId,
            name: agent.tool,
            start_time: timestamp + node.toolStart,
            end_time: timestamp + node.toolEnd,
            completion_start_time: null,
            level: node.toolError ? "ERROR" : "DEFAULT",
            status_message: node.toolError ? "Upstream tool timed out" : null,
            version: null,
            input: JSON.stringify({ tool: agent.tool, task: shape.name }),
            output: JSON.stringify(
              node.toolError
                ? { error: "upstream timeout", tool: agent.tool }
                : { ok: true, tool: agent.tool },
            ),
            metadata: {
              scenario: "views-agents-demo",
              framework: agent.framework,
            },
            provided_model_name: null,
            internal_model_id: null,
            model_parameters: "{}",
            ...EMPTY_USAGE,
            prompt_id: null,
            prompt_name: null,
            prompt_version: null,
            created_at: writtenAt,
            updated_at: writtenAt,
            event_ts: writtenAt,
          }),
        );
      }
    }
  }

  const tracesById = new Map(traces.map((trace) => [trace.id, trace]));
  const events = withV4
    ? [
        ...traces.map(traceToEvent),
        ...observations.flatMap((observation) => {
          const trace = observation.trace_id
            ? tracesById.get(observation.trace_id)
            : undefined;
          return trace ? [observationToEvent(observation, trace)] : [];
        }),
      ]
    : [];

  return {
    traces,
    observations,
    events,
    sessions: [...sessions.values()],
    heroTraceId,
    heroTimestamp,
    heroSessionId,
    counts: {
      traces: traces.length,
      observations: observations.length,
      events: events.length,
      sessions: sessions.size,
      users: userIds.size,
      agents: agentNames.size,
      genAiAgents: genAiNames.size,
      langfuseAgents: langfuseNames.size,
      generations,
      tools,
      errors,
      slowGenerations,
      slowTools,
    },
  };
};

const mergedAgentExpr = (mapAccess: (key: string) => string) =>
  `if(${mapAccess("genAi")} != '', ${mapAccess("genAi")}, ${mapAccess("langfuse")})`;

const run = async (
  ctx: ScenarioContext,
  params: Record<string, string | number | boolean>,
): Promise<SeedSummary> => {
  const startedAt = Date.now();
  const days = params.days as number;
  const tracesPerDay = params["traces-per-day"] as number;
  const withV4 = params.v4 as boolean;

  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new SeedError(
      `--days must be an integer between 1 and 60, got ${days}`,
      "pass the history window, e.g. --days 14",
    );
  }
  if (
    !Number.isInteger(tracesPerDay) ||
    tracesPerDay < 1 ||
    tracesPerDay > 48
  ) {
    throw new SeedError(
      `--traces-per-day must be an integer between 1 and 48, got ${tracesPerDay}`,
      "pass a daily volume, e.g. --traces-per-day 8",
    );
  }

  const fixture = buildFixture(ctx, days, tracesPerDay, withV4);
  const links = [
    tracesListLink(ctx),
    ...(fixture.heroTraceId
      ? [traceLink(ctx, fixture.heroTraceId, fixture.heroTimestamp)]
      : []),
    ...(fixture.heroSessionId ? [sessionLink(ctx, fixture.heroSessionId)] : []),
  ];
  const summary: SeedSummary = {
    scenario: "views-agents-demo",
    target: "clickhouse",
    params,
    projectId: ctx.projectId,
    environment: ctx.environment,
    traceIds: fixture.traces.slice(0, 5).map((trace) => trace.id),
    sessionIds: fixture.sessions.slice(0, 5).map((session) => session.id),
    counts: fixture.counts,
    verified: {},
    links,
    dryRun: ctx.dryRun,
    durationMs: Date.now() - startedAt,
  };
  if (ctx.dryRun) return summary;

  ctx.log(
    `writing ${fixture.sessions.length} sessions, ${fixture.traces.length} traces, ${fixture.observations.length} observations, ${fixture.counts.agents} agents`,
  );
  for (const batch of chunk(fixture.sessions, 200)) {
    await prisma.$transaction(
      batch.map((session) =>
        prisma.traceSession.upsert({
          where: {
            id_projectId: { id: session.id, projectId: ctx.projectId },
          },
          update: {},
          create: {
            id: session.id,
            projectId: ctx.projectId,
            environment: session.environment,
            createdAt: new Date(session.start),
          },
        }),
      ),
    );
  }
  for (const batch of chunk(fixture.traces, 1000)) await createTracesCh(batch);
  for (const batch of chunk(fixture.observations, 1000)) {
    await createObservationsCh(batch);
  }
  for (const batch of chunk(fixture.events, 500)) await createEventsCh(batch);

  const prefix = `${escapeLike(ctx.idPrefix)}-d%`;
  const queryParams = {
    projectId: ctx.projectId,
    prefix,
    genAi: GEN_AI_AGENT_NAME,
    storedGenAi: STORED_GEN_AI_AGENT_NAME,
    langfuse: LANGFUSE_AGENT_NAME,
    sessionIds: fixture.sessions.map((session) => session.id),
  };
  const observationWhere =
    "project_id = {projectId: String} AND id LIKE {prefix: String}";
  const agentWhere = `${observationWhere} AND type = 'AGENT'`;
  const observationAgent = (key: string) => `metadata[{${key}: String}]`;
  summary.verified.traces = await countRows(
    "traces",
    "project_id = {projectId: String} AND id LIKE {prefix: String}",
    queryParams,
    "uniqExact(id)",
  );
  summary.verified.observations = await countRows(
    "observations",
    observationWhere,
    queryParams,
    "uniqExact(id)",
  );
  summary.verified.users = await countRows(
    "traces",
    "project_id = {projectId: String} AND id LIKE {prefix: String}",
    queryParams,
    "uniqExact(user_id)",
  );
  summary.verified.agents = await countRows(
    "observations",
    agentWhere,
    queryParams,
    `uniqExact(${mergedAgentExpr(observationAgent)})`,
  );
  summary.verified.genAiAgents = await countRows(
    "observations",
    `${agentWhere} AND metadata[{genAi: String}] != ''`,
    queryParams,
    "uniqExact(metadata[{genAi: String}])",
  );
  summary.verified.langfuseAgents = await countRows(
    "observations",
    `${agentWhere} AND metadata[{langfuse: String}] != ''`,
    queryParams,
    "uniqExact(metadata[{langfuse: String}])",
  );
  summary.verified.agentsMissingIdentity = await countRows(
    "observations",
    `${agentWhere} AND metadata[{genAi: String}] = '' AND metadata[{langfuse: String}] = ''`,
    queryParams,
  );
  summary.verified.agentsWithBothKeys = await countRows(
    "observations",
    `${agentWhere} AND metadata[{genAi: String}] != '' AND metadata[{langfuse: String}] != ''`,
    queryParams,
  );
  summary.verified.storedGenAiMismatches = await countRows(
    "observations",
    `${agentWhere} AND metadata[{genAi: String}] != metadata[{storedGenAi: String}]`,
    queryParams,
  );
  summary.verified.generations = await countRows(
    "observations",
    `${observationWhere} AND type = 'GENERATION' AND total_cost > 0`,
    queryParams,
  );
  summary.verified.tools = await countRows(
    "observations",
    `${observationWhere} AND type = 'TOOL'`,
    queryParams,
  );
  summary.verified.errors = await countRows(
    "observations",
    `${observationWhere} AND level = 'ERROR'`,
    queryParams,
  );
  summary.verified.slowGenerations = await countRows(
    "observations",
    `${observationWhere} AND type = 'GENERATION' AND dateDiff('millisecond', start_time, end_time) >= 40000`,
    queryParams,
  );
  summary.verified.slowTools = await countRows(
    "observations",
    `${observationWhere} AND type = 'TOOL' AND dateDiff('millisecond', start_time, end_time) >= 25000`,
    queryParams,
  );
  summary.verified.sessions = await prisma.traceSession.count({
    where: { projectId: ctx.projectId, id: { in: queryParams.sessionIds } },
  });

  if (withV4) {
    const eventWhere =
      "project_id = {projectId: String} AND trace_id LIKE {prefix: String} AND is_deleted = 0";
    const eventAgent = (key: string) =>
      `metadata_values[indexOf(metadata_names, {${key}: String})]`;
    summary.verified.events = await countRows(
      "events_core",
      eventWhere,
      queryParams,
      "uniqExact(span_id)",
    );
    summary.verified.eventAgents = await countRows(
      "events_core",
      `${eventWhere} AND type = 'AGENT'`,
      queryParams,
      `uniqExact(${mergedAgentExpr(eventAgent)})`,
    );
    summary.verified.eventAgentsMissingIdentity = await countRows(
      "events_core",
      `${eventWhere} AND type = 'AGENT' AND ${eventAgent("genAi")} = '' AND ${eventAgent("langfuse")} = ''`,
      queryParams,
    );
  }

  const { events: expectedEvents, ...writtenCounts } = fixture.counts;
  const expected: Record<string, number> = {
    ...writtenCounts,
    agentsMissingIdentity: 0,
    agentsWithBothKeys: 0,
    storedGenAiMismatches: 0,
    ...(withV4
      ? {
          events: expectedEvents,
          eventAgents: fixture.counts.agents,
          eventAgentsMissingIdentity: 0,
        }
      : {}),
  };
  for (const [key, count] of Object.entries(expected)) {
    if (summary.verified[key] !== count) {
      throw new SeedError(
        `Readback mismatch: expected ${count} ${key}, found ${summary.verified[key] ?? "missing"}`,
      );
    }
  }

  summary.durationMs = Date.now() - startedAt;
  return summary;
};

export const viewsAgentsDemoScenario: ScenarioDefinition = {
  name: "views-agents-demo",
  description:
    "Six agents (Planner, Researcher, Coder, Reviewer, Support, Triage) across frameworks over 14 days. Agent spans set either gen_ai.agent.name or langfuse.agent.name, so a view OR-merges the keys. Generations carry model, tokens and cost; tools, errors and latency outliers included. Seven tenant user ids and sessions. v4 on by default.",
  supportsV4: true,
  flags: [
    {
      flag: "days",
      type: "number",
      default: 14,
      description:
        "history window in completed UTC days, ending yesterday (1–60)",
    },
    {
      flag: "traces-per-day",
      type: "number",
      default: 8,
      description:
        "traces per day (1–48). Defaults cover all 6 agents and 7 users",
    },
    {
      flag: "v4",
      type: "boolean",
      default: true,
      description:
        "mirror into v4 events tables (on by default; --no-v4 skips it)",
    },
  ],
  run,
};
