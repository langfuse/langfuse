import {
  createEvent,
  createEventsCh,
  type EventRecordInsertType,
} from "../../../src/server";
import { jitter, utcDayStartMs } from "./rng";
import {
  type ScenarioContext,
  type ScenarioDefinition,
  SeedError,
  type SeedSummary,
} from "./types";
import { countRows, escapeLike, traceLink } from "./verify";
import { AGENT_SCOPE_METADATA_KEYS } from "../../../src/features/agentScope/server/agentScopeConditions";

const AGENT_KEYS = [...AGENT_SCOPE_METADATA_KEYS];
const LONG_NAME = `Researcher ${"x".repeat(189)}`;
const BATCH_SIZE = 10_000;
const DAY_MS = 86_400_000;

type AgentScopeParams = { count: number; days: number; names: number };
type AgentMembership = {
  name: string;
  untagged: boolean;
  overlapping: boolean;
};

const parseParams = (
  params: Record<string, string | number | boolean>,
): AgentScopeParams => {
  const count = params["count"] as number;
  const days = params["days"] as number;
  const names = params["names"] as number;
  if (
    !Number.isInteger(count) ||
    count < 1 ||
    !Number.isInteger(days) ||
    days < 1 ||
    !Number.isInteger(names) ||
    names < 3
  ) {
    throw new SeedError(
      "--count and --days must be positive integers; --names must be at least 3",
    );
  }
  return { count, days, names };
};

const agentMembership = (index: number, names: number): AgentMembership => {
  const traceIndex = Math.floor(index / 8);
  const label = traceIndex % 100;
  const genericOrdinal = Math.floor(traceIndex / 100) * 98 + label - 2;
  let name = `Agent-${genericOrdinal % (names - 2)}`;
  if (label === 0) name = "Researcher";
  if (label === 1) name = LONG_NAME;
  const untagged = index % 10 === 9;
  return { name, untagged, overlapping: !untagged && index % 20 === 0 };
};

const traceStartTime = (
  seed: number,
  traceIndex: number,
  days: number,
  end: number,
): number => {
  const fraction = jitter(seed, traceIndex, 0xffffffff) / 0x100000000;
  return end - 8 - Math.floor(fraction * (days * DAY_MS - 7));
};

const agentMetadata = (
  ctx: ScenarioContext,
  index: number,
  membership: AgentMembership,
): Record<string, string> => {
  const traceIndex = Math.floor(index / 8);
  const metadata: Record<string, string> = {
    scenario: "agent-scope",
    request_id: `${ctx.idPrefix}-request-${traceIndex}`,
    "deployment.region": ["eu-west-1", "us-east-1", "ap-southeast-1"][
      traceIndex % 3
    ],
    "deployment.version": `v${1 + (traceIndex % 12)}`,
    "workflow.step": String(index % 8),
    "workflow.category": `category-${traceIndex % 20}`,
    "context.notes": `Synthetic request ${traceIndex}: ${"Evaluate evidence and record the result. ".repeat(7)}`,
  };
  if (membership.untagged) return metadata;
  metadata[AGENT_KEYS[index % AGENT_KEYS.length]] = membership.name;
  if (membership.overlapping) {
    metadata[AGENT_KEYS[0]] = membership.name;
    metadata[AGENT_KEYS[1]] = membership.name;
  }
  return metadata;
};

const buildAgentScopeEvent = (
  ctx: ScenarioContext,
  index: number,
  params: AgentScopeParams,
  membership: AgentMembership,
  end: number,
): EventRecordInsertType => {
  const traceIndex = Math.floor(index / 8);
  const slot = index % 8;
  const metadata = agentMetadata(ctx, index, membership);
  const metadataNames = Object.keys(metadata).sort();
  const start = traceStartTime(ctx.seed, traceIndex, params.days, end) + slot;
  const generation = slot % 2 === 1;
  let type: "AGENT" | "GENERATION" | "TOOL" = "TOOL";
  if (slot === 0) type = "AGENT";
  else if (generation) type = "GENERATION";
  return createEvent({
    id: `${ctx.idPrefix}-span-${index}`,
    span_id: `${ctx.idPrefix}-span-${index}`,
    trace_id: `${ctx.idPrefix}-trace-${traceIndex}`,
    parent_span_id: slot === 0 ? "" : `${ctx.idPrefix}-span-${traceIndex * 8}`,
    project_id: ctx.projectId,
    environment: ctx.environment,
    type,
    name:
      slot === 0 ? membership.name : `${generation ? "model" : "tool"}-${slot}`,
    trace_name: `workflow-${traceIndex % 50}`,
    user_id: `user-${traceIndex % 97}`,
    session_id: null,
    level: index % 97 === 0 ? "ERROR" : "DEFAULT",
    start_time: start,
    end_time: start + 50 + jitter(ctx.seed, index, 2000),
    completion_start_time: generation ? start + 25 : null,
    metadata_names: metadataNames,
    metadata_values: metadataNames.map((key) => metadata[key]),
    input: JSON.stringify({
      request: traceIndex,
      prompt:
        "Review the supplied evidence and return a concise answer. ".repeat(8),
    }),
    output: JSON.stringify({
      step: slot,
      response: `Evidence ${traceIndex} was reviewed. ${"The synthetic result is supported by the recorded sources. ".repeat(8)}`,
    }),
    provided_model_name: generation
      ? `synthetic-model-${traceIndex % 12}`
      : null,
    usage_details: generation
      ? {
          input: 300 + (index % 2000),
          output: 100 + (index % 500),
          total: 400 + (index % 2000) + (index % 500),
        }
      : {},
    cost_details: generation
      ? { input: 0.0003, output: 0.0001, total: 0.0004 }
      : {},
    created_at: end,
    updated_at: end,
    event_ts: end,
  });
};

const writeEvents = async (
  ctx: ScenarioContext,
  params: AgentScopeParams,
  end: number,
): Promise<Record<string, number>> => {
  const expected = {
    events: params.count,
    researcher: 0,
    longName: 0,
    untagged: 0,
    overlapping: 0,
    agentNames: 0,
  };
  const seenNames = new Set<string>();
  for (let first = 0; first < params.count; first += BATCH_SIZE) {
    const batch: EventRecordInsertType[] = [];
    for (
      let index = first;
      index < Math.min(first + BATCH_SIZE, params.count);
      index++
    ) {
      const membership = agentMembership(index, params.names);
      batch.push(buildAgentScopeEvent(ctx, index, params, membership, end));
      seenNames.add(membership.name);
      expected.untagged += Number(membership.untagged);
      expected.overlapping += Number(membership.overlapping);
      expected.researcher += Number(
        !membership.untagged && membership.name === "Researcher",
      );
      expected.longName += Number(
        !membership.untagged && membership.name === LONG_NAME,
      );
    }
    await createEventsCh(batch);
    ctx.log(`wrote ${first + batch.length}/${params.count} events`);
  }
  expected.agentNames = seenNames.size;
  return expected;
};

const verifyReadback = async (
  ctx: ScenarioContext,
  expected: Record<string, number>,
): Promise<Record<string, number>> => {
  const where =
    "project_id = {projectId: String} AND span_id LIKE {prefix: String}";
  const bind = {
    projectId: ctx.projectId,
    prefix: `${escapeLike(ctx.idPrefix)}-span-%`,
  };
  const verified: Record<string, number> = {
    events: await countRows("events_full", where, bind, "uniqExact(span_id)"),
    agentNames: await countRows(
      "events_full",
      where,
      { ...bind, keys: AGENT_KEYS },
      "uniqExactArray(arrayFilter((value, key) -> has({keys: Array(String)}, key), metadata_values, metadata_names))",
    ),
  };
  for (const [label, name] of [
    ["researcher", "Researcher"],
    ["longName", LONG_NAME],
  ]) {
    verified[label] = await countRows(
      "events_full",
      `${where} AND arrayExists((key, value) -> has({keys: Array(String)}, key) AND value = {name: String}, metadata_names, metadata_values)`,
      { ...bind, keys: AGENT_KEYS, name },
      "uniqExact(span_id)",
    );
  }
  for (const [label, comparison] of [
    ["untagged", "= 0"],
    ["overlapping", "> 1"],
  ]) {
    verified[label] = await countRows(
      "events_full",
      `${where} AND arrayCount(key -> has({keys: Array(String)}, key), metadata_names) ${comparison}`,
      { ...bind, keys: AGENT_KEYS },
      "uniqExact(span_id)",
    );
  }
  for (const [key, value] of Object.entries(expected)) {
    if (verified[key] !== value) {
      throw new SeedError(
        `Readback mismatch for ${key}: expected ${value}, got ${verified[key]}`,
      );
    }
  }
  return verified;
};

const run = async (
  ctx: ScenarioContext,
  params: Record<string, string | number | boolean>,
): Promise<SeedSummary> => {
  const startedAt = Date.now();
  const parsed = parseParams(params);
  const end = utcDayStartMs();
  const traceId = `${ctx.idPrefix}-trace-0`;
  const counts = ctx.dryRun
    ? { events: parsed.count }
    : await writeEvents(ctx, parsed, end);
  const verified = ctx.dryRun ? {} : await verifyReadback(ctx, counts);
  return {
    scenario: "agent-scope",
    target: "clickhouse",
    params,
    projectId: ctx.projectId,
    environment: ctx.environment,
    traceIds: [traceId],
    sessionIds: [],
    counts,
    verified,
    links: [
      traceLink(ctx, traceId, traceStartTime(ctx.seed, 0, parsed.days, end)),
    ],
    dryRun: ctx.dryRun,
    durationMs: Date.now() - startedAt,
  };
};

export const agentScopeScenario: ScenarioDefinition = {
  name: "agent-scope",
  description:
    "Batched native v4 observations across exact agent-name aliases, including overlap, untagged descendants, a configurable name pool and a 200-codepoint name for full-table routing benchmarks.",
  supportsV4: true,
  flags: [
    {
      flag: "count",
      type: "number",
      default: 100_000,
      description: "number of event rows (eight observations per trace)",
    },
    {
      flag: "days",
      type: "number",
      default: 14,
      description: "past UTC days covered by deterministic timestamps",
    },
    {
      flag: "names",
      type: "number",
      default: 1000,
      description:
        "agent-name pool cap including Researcher and a 200-codepoint name; small runs may use fewer names",
    },
  ],
  run,
};
