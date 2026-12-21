import { prisma } from "../../../src/db";
import {
  createEventsCh,
  createScoresCh,
  createTraceScore,
  createObservation,
  createObservationsCh,
  createTrace,
  createTracesCh,
  type ObservationRecordInsertType,
} from "../../../src/server";
import { observationToEvent, traceToEvent } from "./event-mirror";
import { encodeFiltersGeneric } from "../../../src/features/filters/filterQueryEncoding";
import {
  GEN_INPUT_PRICE,
  GEN_OUTPUT_PRICE,
  generationUsageCost,
} from "./payload";
import { jitter, utcDayStartMs } from "./rng";
import {
  chunk,
  type ScenarioContext,
  type ScenarioDefinition,
  SeedError,
  type SeedSummary,
} from "./types";
import { countRows, sessionLink, traceLink } from "./verify";

const NAME_KEYS = [
  "attributes.agent.name",
  "lc_agent_name",
  "attributes.gen_ai.agent.name",
] as const;
const OPERATION = "attributes.gen_ai.operation.name";
const OPENINFERENCE_KIND = "attributes.openinference.span.kind";
const DAY_MS = 86_400_000;

const UNKNOWN_PRICE_MODEL = "internal-router-v2";
const FREE_MODEL = "llama-3.3-70b";
/** Paid models; `price` scales the generation's price pair. */
const PAID_MODELS = [
  { name: "gpt-5", price: 1.2 },
  { name: "gpt-5-mini", price: 0.25 },
  { name: "claude-sonnet-4-5", price: 2.5 },
  { name: "gemini-2.5-flash", price: 0.3 },
];
/** Percent of an agent's paid generations per PAID_MODELS entry. */
const DEFAULT_MODEL_MIX = [45, 25, 20, 10];
const AGENT_MODEL_MIX = new Map([
  ["Policy desk", [60, 0, 40, 0]],
  ["Researcher", [30, 0, 60, 10]],
  ["Planner", [80, 20, 0, 0]],
  ["Archive", [0, 60, 0, 40]],
  ["Support triage", [55, 35, 10, 0]],
  ["Knowledge search", [20, 50, 0, 30]],
  ["Quality reviewer", [50, 0, 50, 0]],
  ["Inbox assistant", [65, 35, 0, 0]],
]);

/** Tools per agent, most used first; errors land on the `flaky` tool. */
const AGENT_TOOLS = new Map<string, { tools: string[]; flaky: string }>([
  [
    "Help center",
    {
      tools: ["search_docs", "open_article", "check_status"],
      flaky: "open_article",
    },
  ],
  [
    "Policy desk",
    {
      tools: [
        "read_policy",
        "search_reference",
        "fetch_document",
        "compare_clauses",
        "check_compliance",
        "cite_regulation",
      ],
      flaky: "fetch_document",
    },
  ],
  [
    "Researcher",
    {
      tools: [
        "web_search",
        "fetch_document",
        "search_documents",
        "rerank_results",
        "extract_citations",
      ],
      flaky: "fetch_document",
    },
  ],
  [
    "Planner",
    {
      tools: [
        "list_open_tasks",
        "create_plan",
        "check_calendar",
        "assign_owner",
        "estimate_effort",
      ],
      flaky: "check_calendar",
    },
  ],
  [
    "Archive",
    {
      tools: [
        "store_document",
        "lookup_archive_index",
        "tag_record",
        "verify_checksum",
      ],
      flaky: "lookup_archive_index",
    },
  ],
  [
    "Support triage",
    {
      tools: [
        "lookup_customer",
        "search_tickets",
        "create_ticket",
        "classify_intent",
        "send_email",
        "escalate_case",
      ],
      flaky: "create_ticket",
    },
  ],
  [
    "Knowledge search",
    {
      tools: [
        "search_reference",
        "rerank_results",
        "fetch_document",
        "run_sql",
        "expand_query",
      ],
      flaky: "run_sql",
    },
  ],
  [
    "Quality reviewer",
    {
      tools: [
        "fetch_transcript",
        "score_response",
        "check_guidelines",
        "flag_issue",
        "request_revision",
      ],
      flaky: "score_response",
    },
  ],
  [
    "Inbox assistant",
    {
      tools: [
        "read_inbox",
        "classify_message",
        "draft_reply",
        "send_email",
        "lookup_contact",
        "schedule_followup",
      ],
      flaky: "send_email",
    },
  ],
  [
    "Web search",
    {
      tools: ["web_search", "fetch_page", "extract_content", "rerank_results"],
      flaky: "fetch_page",
    },
  ],
  [
    "Billing agent",
    {
      tools: [
        "lookup_invoice",
        "run_sql",
        "lookup_customer",
        "issue_refund",
        "send_receipt",
      ],
      flaky: "run_sql",
    },
  ],
  [
    "Escalation desk",
    {
      tools: [
        "lookup_customer",
        "create_ticket",
        "page_on_call",
        "notify_manager",
      ],
      flaky: "page_on_call",
    },
  ],
]);
/** Relative call share by position in an agent's tool list. */
const TOOL_SHARES = [44, 24, 14, 9, 6, 3];
/** Tool calls in one run, picked uniformly. */
const CALLS_PER_RUN = [0, 1, 1, 1, 2, 2, 2, 3, 3, 4];

type Node = {
  key: string;
  parent: string | null;
  name: string;
  type: ObservationRecordInsertType["type"];
  metadata: Record<string, string>;
  start: number;
  end: number;
  price?: "paid" | "unknown" | "free";
  error?: boolean;
  usageInput?: number;
  usageOutput?: number;
  prices?: { input: number; output: number };
};

type Shape = {
  key: string;
  nodes: Node[];
  at?: number;
  fixture?: string;
  title?: string;
};

const identity = (name: string, key: number): Record<string, string> => ({
  [NAME_KEYS[key]]: name,
});

const runNode = (
  key: string,
  parent: string | null,
  name: string,
  alias: number,
  start: number,
  end: number,
): Node => ({
  key,
  parent,
  name: `invoke_agent ${name}`,
  type: "AGENT",
  metadata: {
    ...identity(name, alias),
    [OPERATION]: "invoke_agent",
    "scope.name": "pydantic-ai",
  },
  start,
  end,
});

const generation = (
  key: string,
  parent: string,
  metadata: Record<string, string>,
  start: number,
  end: number,
  price: "paid" | "unknown" | "free" = "paid",
): Node => ({
  key,
  parent,
  name: "model completion",
  type: "GENERATION",
  metadata,
  start,
  end,
  price,
});

/** Agent name on the node, else on its nearest labeled ancestor. */
function agentOf(node: Node, byKey: Map<string, Node>): string | undefined {
  const name = NAME_KEYS.map((key) => node.metadata[key]).find(Boolean);
  if (name) return name;
  const parent = node.parent ? byKey.get(node.parent) : undefined;
  return parent ? agentOf(parent, byKey) : undefined;
}

/** Model for a paid generation; depends only on the seed, the agent and the row key. */
function paidModel(seed: number, agent: string | undefined, rowKey: string) {
  const mix = AGENT_MODEL_MIX.get(agent ?? "") ?? DEFAULT_MODEL_MIX;
  let index = 7;
  for (const char of rowKey)
    index = (index * 31 + char.charCodeAt(0)) % 1_000_003;
  let roll = jitter(seed, index, 99);
  let pick = 0;
  while (roll >= mix[pick]) roll -= mix[pick++];
  return PAID_MODELS[pick];
}

/**
 * Tool calls of one run, labeled with the agent and laid out in sequence
 * across the window. A failed run ends on a failing call of the flaky tool.
 */
function toolCalls(
  roll: (salt: number, max?: number) => number,
  agent: string,
  parent: string,
  start: number,
  window: number,
  failed: boolean,
): Node[] {
  const known = AGENT_TOOLS.get(agent);
  if (!known) return [];
  const shares = TOOL_SHARES.slice(0, known.tools.length);
  const total = shares.reduce((sum, share) => sum + share, 0);
  const count = Math.max(
    failed ? 1 : 0,
    CALLS_PER_RUN[roll(0, CALLS_PER_RUN.length - 1)],
  );
  return Array.from({ length: count }, (_, call): Node => {
    let remaining = roll(1 + call * 3, total - 1);
    let pick = 0;
    while (remaining >= shares[pick]) remaining -= shares[pick++];
    const failing = failed && call === count - 1;
    const name = failing ? known.flaky : known.tools[pick];
    return {
      key: `${parent}-tool-${call}`,
      parent,
      name,
      type: "TOOL",
      metadata: identity(agent, roll(2 + call * 3, 2)),
      start: Math.round(start + (window * call) / count),
      end: Math.round(start + (window * (call + 0.9)) / count),
      error: failing || (name === known.flaky && roll(3 + call * 3) < 9),
    };
  });
}

const shapes = (): Shape[] => [
  {
    key: "nested",
    nodes: [
      runNode("planner", null, "Planner", 2, 0, 20_000),
      generation("plan-model", "planner", identity("Planner", 1), 100, 2200),
      {
        key: "delegate",
        parent: "planner",
        name: "consult_researcher",
        type: "TOOL",
        metadata: {},
        start: 2400,
        end: 18_000,
      },
      {
        key: "wrapper",
        parent: "delegate",
        name: "workflow",
        type: "SPAN",
        metadata: { [OPENINFERENCE_KIND]: "CHAIN" },
        start: 2450,
        end: 17_950,
      },
      {
        key: "researcher",
        parent: "wrapper",
        name: "Researcher",
        type: "AGENT",
        metadata: {
          ...identity("Researcher", 0),
          ...identity("Researcher", 1),
          [OPENINFERENCE_KIND]: "AGENT",
        },
        start: 2500,
        end: 17_900,
      },
      generation(
        "research-model",
        "researcher",
        identity("Researcher", 2),
        2600,
        6500,
      ),
      {
        key: "search",
        parent: "researcher",
        name: "search_documents",
        type: "TOOL",
        metadata: identity("Researcher", 1),
        start: 6600,
        end: 9500,
      },
      generation(
        "research-answer",
        "researcher",
        identity("Researcher", 0),
        9600,
        17_800,
      ),
    ],
  },
  {
    key: "split-aliases",
    nodes: [
      runNode("policy", null, "Policy desk", 2, 0, 9000),
      generation("model-a", "policy", identity("Policy desk", 1), 100, 1700),
      {
        key: "tool",
        parent: "policy",
        name: "read_policy",
        type: "TOOL",
        metadata: identity("Policy desk", 0),
        start: 1800,
        end: 2500,
      },
      generation(
        "overlap",
        "policy",
        Object.fromEntries(NAME_KEYS.map((key) => [key, "Policy desk"])),
        2600,
        5500,
      ),
      generation(
        "unpriced",
        "policy",
        identity("Policy desk", 1),
        5600,
        7200,
        "unknown",
      ),
      generation(
        "free",
        "policy",
        identity("Policy desk", 2),
        7300,
        8900,
        "free",
      ),
    ],
  },
  {
    key: "sibling-executions",
    nodes: [
      {
        key: "batch",
        parent: null,
        name: "batch requests",
        type: "SPAN",
        metadata: {},
        start: 0,
        end: 15_000,
      },
      runNode("research-one", "batch", "Researcher", 2, 100, 5000),
      generation("first-answer", "research-one", {}, 200, 4900),
      runNode("research-two", "batch", "Researcher", 0, 5200, 10_000),
      generation("second-answer", "research-two", {}, 5300, 9900),
      runNode("archive", "batch", "Archive", 2, 10_200, 14_900),
      generation("archive-answer", "archive", {}, 10_300, 14_800),
    ],
  },
  {
    key: "boundary-only",
    nodes: [
      runNode("boundary", null, "Boundary only", 2, 0, 8000),
      generation("untagged-model", "boundary", {}, 100, 2500),
      {
        key: "untagged-tool",
        parent: "boundary",
        name: "lookup_reference",
        type: "TOOL",
        metadata: {},
        start: 2600,
        end: 4900,
      },
      generation("untagged-answer", "boundary", {}, 5000, 7900),
    ],
  },
  {
    key: "unknown-pricing",
    nodes: [
      runNode("unknown", null, "Unknown pricing", 2, 0, 3200),
      generation(
        "unknown-model",
        "unknown",
        identity("Unknown pricing", 2),
        100,
        3100,
        "unknown",
      ),
    ],
  },
  {
    key: "zero-cost",
    nodes: [
      runNode("free", null, "Free model", 2, 0, 2200),
      generation(
        "free-model",
        "free",
        identity("Free model", 1),
        100,
        2100,
        "free",
      ),
    ],
  },
  {
    key: "named-non-runs",
    nodes: [
      {
        key: "workflow",
        parent: null,
        name: "workflow",
        type: "AGENT",
        metadata: { [OPENINFERENCE_KIND]: "AGENT" },
        start: 0,
        end: 16_000,
      },
      {
        key: "chain",
        parent: "workflow",
        name: "RunnableSequence",
        type: "CHAIN",
        metadata: identity("Chain only", 1),
        start: 100,
        end: 15_900,
      },
      generation("named-model", "chain", identity("Model only", 0), 200, 6200),
      {
        key: "named-tool",
        parent: "chain",
        name: "fetch_context",
        type: "TOOL",
        metadata: identity("Model only", 2),
        start: 6300,
        end: 15_800,
        error: true,
      },
      {
        ...runNode(
          "unsupported",
          "workflow",
          "Unsupported producer",
          2,
          300,
          4500,
        ),
        metadata: {
          ...identity("Unsupported producer", 2),
          [OPERATION]: "invoke_agent",
          "scope.name": "gen_ai",
        },
      },
    ],
  },
  {
    key: "conflicting-boundary",
    nodes: [
      runNode("planner", null, "Planner", 2, 0, 15_000),
      {
        ...runNode("conflict", "planner", "Researcher", 0, 100, 14_900),
        metadata: {
          ...identity("Researcher", 0),
          ...identity("Reviewer", 1),
          [OPERATION]: "invoke_agent",
        },
      },
      runNode("archive", "conflict", "Archive", 2, 200, 14_800),
      generation("answer", "archive", {}, 300, 14_700),
    ],
  },
  {
    key: "missing-parent",
    nodes: [
      runNode("planner", null, "Planner", 2, 0, 7000),
      runNode("orphan", "missing-span", "Researcher", 2, 100, 6900),
      generation("answer", "orphan", {}, 200, 6800),
    ],
  },
];

function activityPrice(variant: number): "paid" | "unknown" | "free" {
  if (variant < 5) return "unknown";
  if (variant < 9) return "free";
  return "paid";
}

function inferredBucketCase(): Shape {
  return {
    key: "inferred-two-buckets",
    at: -10_000,
    nodes: [
      {
        key: "workflow",
        parent: null,
        name: "answer a synthetic request",
        type: "SPAN",
        metadata: {},
        start: 0,
        end: 30_000,
      },
      ...Array.from({ length: 10 }, (_, index): Node => {
        const start = 500 + index * 2500;
        if (index % 3 === 1)
          return {
            key: `research-${index}`,
            parent: "workflow",
            name: "lookup_reference",
            type: "TOOL",
            metadata: identity("Researcher", index % 3),
            start,
            end: start + 1400,
          };
        const node = generation(
          `research-${index}`,
          "workflow",
          identity("Researcher", index % 3),
          start,
          start + 1600,
        );
        if (index === 2) node.price = "unknown";
        if (index === 3) node.price = "free";
        return node;
      }),
      generation(
        "planner-model",
        "workflow",
        identity("Planner", 2),
        25_000,
        27_000,
      ),
      {
        key: "planner-tool",
        parent: "workflow",
        name: "format_reference",
        type: "TOOL",
        metadata: identity("Planner", 1),
        start: 28_000,
        end: 29_000,
      },
    ],
  };
}

function activityShapes(
  seed: number,
  day: number,
  dayStart: number,
  days: number,
  nominal: number,
  showcase: boolean,
): Shape[] {
  if (nominal === 0) return [];
  const weekend = [0, 6].includes(new Date(dayStart).getUTCDay());
  const trend = 0.7 + (0.3 * (days - 1 - day)) / Math.max(1, days - 1);
  const count = Math.max(
    1,
    Math.round(
      nominal *
        (weekend ? 0.42 : 1) *
        trend *
        (0.85 + jitter(seed, 90_000 + day, 30) / 100),
    ),
  );
  const agents = [
    "Policy desk",
    "Researcher",
    "Planner",
    "Archive",
    "Support triage",
    "Knowledge search",
    "Quality reviewer",
    "Inbox assistant",
  ];
  const hours = [
    1, 1, 1, 1, 1, 2, 4, 8, 13, 16, 19, 21, 15, 20, 22, 18, 16, 11, 7, 5, 4, 3,
    2, 1,
  ];
  const totalWeight = hours.reduce((sum, weight) => sum + weight, 0);
  return Array.from({ length: count }, (_, index) => {
    const sample = day * 10_000 + index * 19;
    let remaining = jitter(seed, sample + 1, totalWeight - 1);
    let hour = 0;
    while (remaining >= hours[hour]) remaining -= hours[hour++];
    const at =
      hour * 3_600_000 +
      jitter(seed, sample + 2, 54) * 60_000 +
      jitter(seed, sample + 3, 59_999);
    const duration = Math.round(
      (3500 + jitter(seed, sample + 4, 40_000)) *
        (hour >= 9 && hour <= 16 ? 1.3 : 0.85),
    );
    const inferredName = index % 3 === 0 ? "Support triage" : "Help center";
    const name = showcase ? inferredName : agents[index % agents.length];
    const failed = jitter(seed, sample + 5, 99) < 4;
    const model = (
      key: string,
      start: number,
      end: number,
      alias: number,
      variant: number,
    ): Node => ({
      ...generation(
        key,
        "run",
        identity(name, alias),
        start,
        end,
        activityPrice(variant),
      ),
      usageInput: 1500 + jitter(seed, sample + start, 4000),
      usageOutput: 200 + jitter(seed, sample + end, 1200),
      prices: { input: 0.000001, output: 0.000004 },
    });
    const first = model(
      "draft",
      100,
      Math.round(duration * 0.35),
      (index + 1) % 3,
      jitter(seed, sample + 6, 99),
    );
    const last = model(
      "answer",
      Math.round(duration * 0.65),
      duration - 100,
      (index + 2) % 3,
      jitter(seed, sample + 7, 99),
    );
    last.metadata = Object.fromEntries(NAME_KEYS.map((key) => [key, name]));
    const calls = [
      first,
      ...toolCalls(
        (salt, max = 99) =>
          jitter(seed, 1_000_000 + (day * 2000 + index) * 16 + salt, max),
        name,
        "run",
        Math.round(duration * 0.38),
        Math.round(duration * 0.22),
        failed,
      ),
      last,
    ];
    const root = runNode("run", null, name, index % 3, 0, duration);
    root.error = failed;
    const nodes = [root];
    if (showcase) {
      root.type = "SPAN";
      root.name = "answer_question";
      root.metadata = {};
      // Alternate labeled children with a named boundary and unlabeled descendants.
      if (index % 3 === 1) {
        nodes.push(
          {
            key: "agent",
            parent: "run",
            name,
            type: "AGENT",
            metadata: identity(name, 0),
            start: 20,
            end: duration - 20,
            error: failed,
          },
          {
            key: "step",
            parent: "agent",
            name: "step",
            type: "SPAN",
            metadata: {},
            start: 40,
            end: duration - 40,
          },
        );
        for (const call of calls) {
          call.parent = "step";
          call.metadata = {};
        }
      }
    }
    return {
      key: `activity-${index}`,
      fixture: "activity",
      title: `${name}: ${failed ? "retry a delayed lookup" : "resolve a synthetic request"}`,
      at: showcase && day === 0 && index === 1 ? DAY_MS - 60_000 : at,
      nodes: [...nodes, ...calls],
    };
  });
}

type Step = { agent: string; calls?: Step[] };

/** Multi-agent requests: each caller reaches its callees through an unlabeled tool. */
function workflowShapes(
  seed: number,
  day: number,
  dayStart: number,
  days: number,
  nominal: number,
): Shape[] {
  if (nominal === 0) return [];
  const weekend = [0, 6].includes(new Date(dayStart).getUTCDay());
  const trend = 0.7 + (0.3 * (days - 1 - day)) / Math.max(1, days - 1);
  const count = Math.max(
    1,
    Math.round(
      nominal *
        (weekend ? 0.42 : 1) *
        trend *
        (0.85 + jitter(seed, 190_000 + day, 30) / 100),
    ),
  );
  const hours = [
    1, 1, 1, 1, 1, 2, 4, 8, 13, 16, 19, 21, 15, 20, 22, 18, 16, 11, 7, 5, 4, 3,
    2, 1,
  ];
  const totalWeight = hours.reduce((sum, weight) => sum + weight, 0);
  return Array.from({ length: count }, (_, index) => {
    const sample = 5_000_000 + day * 100_000 + index * 53;
    const roll = (salt: number, max = 99) => jitter(seed, sample + salt, max);
    let remaining = roll(1, totalWeight - 1);
    let hour = 0;
    while (remaining >= hours[hour]) remaining -= hours[hour++];
    const at = hour * 3_600_000 + roll(2, 54) * 60_000 + roll(3, 59_999);

    const researcher = (salt: number): Step => ({
      agent: "Researcher",
      calls: Array.from(
        { length: roll(salt) < 35 ? 1 + roll(salt + 1, 2) : 0 },
        () => ({ agent: "Web search" }),
      ),
    });
    const knowledge = (salt: number): Step => ({
      agent: "Knowledge search",
      calls: roll(salt) < 55 ? [researcher(salt + 2)] : [],
    });
    const support = (salt: number, review: number): Step => {
      let searches = 1;
      if (roll(salt) < 30) searches++;
      if (roll(salt + 1) < 8) searches++;
      return {
        agent: "Support triage",
        calls: [
          ...Array.from({ length: searches }, (_, search) =>
            knowledge(salt + 10 + search * 5),
          ),
          ...(roll(salt + 2) < review ? [{ agent: "Quality reviewer" }] : []),
          ...(roll(salt + 3) < 22 ? [{ agent: "Billing agent" }] : []),
          ...(roll(salt + 4) < 8 ? [{ agent: "Escalation desk" }] : []),
        ],
      };
    };
    const kind = roll(4);
    let title = "Resolve a synthetic support request";
    let tree = support(20, 70);
    if (kind >= 50 && kind < 70) {
      title = "Route a synthetic inbox message";
      tree = {
        agent: "Inbox assistant",
        calls: [
          roll(5) < 75
            ? support(60, 40)
            : { agent: "Planner", calls: [{ agent: "Policy desk" }] },
        ],
      };
    } else if (kind >= 70 && kind < 92) {
      title = "Review a synthetic policy change";
      tree = {
        agent: "Planner",
        calls: [
          {
            agent: "Policy desk",
            calls: [{ agent: roll(6) < 70 ? "Archive" : "Quality reviewer" }],
          },
          ...(roll(7) < 40 ? [researcher(100)] : []),
        ],
      };
    } else if (kind >= 92) {
      title = "Audit a synthetic support answer";
      tree = { agent: "Quality reviewer", calls: [support(140, 0)] };
    }

    const nodes: Node[] = [];
    const tools: Node[] = [];
    const failed = roll(8) < 3;
    const model = (
      key: string,
      parent: string,
      name: string,
      start: number,
    ) => {
      const id = nodes.length;
      const node: Node = {
        ...generation(
          key,
          parent,
          identity(name, id % 3),
          start,
          start + 600 + roll(200 + id, 2400),
          activityPrice(roll(300 + id)),
        ),
        usageInput: 1500 + roll(400 + id, 4000),
        usageOutput: 200 + roll(500 + id, 1200),
        prices: { input: 0.000001, output: 0.000004 },
      };
      nodes.push(node);
      return node.end;
    };
    // Lays out one execution and its calls in sequence; returns when it ends.
    const build = (
      step: Step,
      parent: string | null,
      start: number,
    ): number => {
      const id = nodes.length;
      const key = `run-${id}`;
      const run = runNode(key, parent, step.agent, id % 3, start, 0);
      nodes.push(run);
      const toolRoll = (salt: number, max = 99) =>
        jitter(
          seed,
          10_000_000 + (day * 2000 + index) * 4096 + id * 16 + salt,
          max,
        );
      const used = toolCalls(
        toolRoll,
        step.agent,
        key,
        start + 60,
        400 + toolRoll(13, 2600),
        failed && parent === null,
      );
      tools.push(...used);
      const ready = used.length > 0 ? used[used.length - 1].end : start;
      let cursor = model(`${key}-plan`, key, step.agent, ready + 60) + 80;
      for (const [call, callee] of (step.calls ?? []).entries()) {
        const tool: Node = {
          key: `${key}-call-${call}`,
          parent: key,
          name: `ask_${callee.agent.toLowerCase().replaceAll(" ", "_")}`,
          type: "TOOL",
          metadata: {},
          start: cursor,
          end: 0,
        };
        nodes.push(tool);
        tool.end = build(callee, tool.key, cursor + 40) + 40;
        cursor = tool.end + 80;
      }
      if ((step.calls ?? []).length > 0)
        cursor = model(`${key}-answer`, key, step.agent, cursor) + 60;
      run.end = cursor;
      return cursor;
    };
    build(tree, null, 0);
    nodes[0].error = failed;
    return {
      key: `workflow-${index}`,
      fixture: "workflow",
      title,
      at,
      nodes: [...nodes, ...tools],
    };
  });
}

function relationsDemoShapes(): Shape[] {
  const model = (
    key: string,
    parent: string,
    name: string,
    start: number,
    end: number,
    price: "paid" | "unknown" | "free" = "paid",
  ): Node => ({
    ...generation(
      key,
      parent,
      Object.fromEntries(NAME_KEYS.map((key) => [key, name])),
      start,
      end,
      price,
    ),
    usageInput: 1800 + (start % 3700),
    usageOutput: 260 + (end % 1100),
    prices: { input: 0.000001, output: 0.000004 },
  });
  const support = Array.from({ length: 3 }, (_, index): Shape => {
    const scale = (time: number) => Math.round(time * (1 + index * 0.12));
    const nodes: Node[] = [
      runNode("triage", null, "Support triage", 0, 0, 18_000),
      model("triage-model", "triage", "Support triage", 100, 1600),
      {
        key: "search-tool",
        parent: "triage",
        name: "consult_knowledge_base",
        type: "TOOL",
        metadata: {},
        start: 2000,
        end: 11_000,
      },
      runNode("search", "search-tool", "Knowledge search", 1, 2100, 10_800),
      model(
        "search-model",
        "search",
        "Knowledge search",
        2200,
        4000,
        index === 1 ? "free" : "paid",
      ),
      {
        key: "research-tool",
        parent: "search",
        name: "investigate_reference",
        type: "TOOL",
        metadata: {},
        start: 4200,
        end: 10_000,
      },
      runNode("researcher", "research-tool", "Researcher", 2, 4300, 9900),
      model("research-model", "researcher", "Researcher", 4500, 9800),
      {
        key: "review-tool",
        parent: "triage",
        name: "review_in_parallel",
        type: "TOOL",
        metadata: {},
        start: 2000,
        end: 17_000,
      },
      runNode("review", "review-tool", "Quality reviewer", 0, 2200, 16_900),
      model(
        "review-model",
        "review",
        "Quality reviewer",
        2400,
        16_700,
        index === 2 ? "unknown" : "paid",
      ),
      model("answer", "triage", "Support triage", 17_100, 17_900),
    ];
    return {
      key: `relations-support-${index}`,
      title: `Resolve a synthetic support request (${index + 1})`,
      nodes: nodes.map((node) => ({
        ...node,
        start: scale(node.start),
        end: scale(node.end),
      })),
    };
  });
  const policy = Array.from({ length: 2 }, (_, index): Shape => ({
    key: `relations-policy-${index}`,
    title: `Review and archive a synthetic policy (${index + 1})`,
    nodes: [
      runNode("planner", null, "Planner", 2, 0, 21_000 + index * 1000),
      model("plan-model", "planner", "Planner", 100, 2000),
      {
        key: "policy-tool",
        parent: "planner",
        name: "request_policy_review",
        type: "TOOL",
        metadata: {},
        start: 2200,
        end: 18_000,
      },
      runNode("policy", "policy-tool", "Policy desk", 0, 2300, 17_900),
      model("policy-model", "policy", "Policy desk", 2400, 7500),
      {
        key: "archive-tool",
        parent: "policy",
        name: "archive_review",
        type: "TOOL",
        metadata: {},
        start: 7700,
        end: 17_800,
      },
      runNode("archive", "archive-tool", "Archive", 1, 7800, 17_700),
      model(
        "archive-model",
        "archive",
        "Archive",
        7900,
        17_600,
        index === 0 ? "free" : "paid",
      ),
      model("answer", "planner", "Planner", 18_100, 20_900),
    ],
  }));
  const controls: Shape[] = [
    {
      key: "relations-siblings",
      title: "Independent parallel agents: no handoff",
      nodes: [
        {
          key: "batch",
          parent: null,
          name: "independent requests",
          type: "SPAN",
          metadata: {},
          start: 0,
          end: 16_000,
        },
        ...["Support triage", "Knowledge search", "Quality reviewer"].flatMap(
          (name, index) => {
            const key = ["triage", "search", "review"][index];
            return [
              runNode(
                key,
                "batch",
                name,
                index,
                100 + index * 300,
                14_000 + index * 500,
              ),
              model(
                `${key}-model`,
                key,
                name,
                900 + index * 300,
                13_900 + index * 500,
              ),
            ];
          },
        ),
      ],
    },
    {
      key: "relations-conflict",
      title: "Ambiguous identity: do not infer a handoff",
      nodes: [
        runNode("planner", null, "Planner", 0, 0, 12_000),
        {
          ...runNode("conflict", "planner", "Researcher", 0, 500, 11_000),
          metadata: {
            ...runNode("conflict", "planner", "Researcher", 0, 500, 11_000)
              .metadata,
            ...identity("Quality reviewer", 1),
          },
        },
        runNode("archive", "conflict", "Archive", 2, 1000, 10_500),
        model("archive-model", "archive", "Archive", 1100, 10_400, "unknown"),
      ],
    },
    {
      key: "relations-missing",
      title: "Incomplete parent chain: do not infer a handoff",
      nodes: [
        runNode("planner", "unrecorded-parent", "Planner", 0, 0, 9000),
        runNode("researcher", "planner", "Researcher", 1, 100, 8900),
        model("research-model", "researcher", "Researcher", 200, 8800),
      ],
    },
  ];
  return [...support, ...policy, ...controls].map((shape, index) => ({
    ...shape,
    fixture: "relations-demo",
    at: (23 * 60 + 56) * 60_000 + index * 25_000,
  }));
}

const replyPrompt = "demo/support-reply";
const replyInstructions = [
  "Answer the support question.",
  "Answer in one sentence. Give the next action and name the relevant setting.",
];
const followUps = [
  [
    "What if I lost my recovery codes too?",
    "Request an identity check from the sign-in page.",
  ],
  [
    "Does this change past invoices?",
    "Past invoices stay unchanged. Request a correction from Billing.",
  ],
  [
    "Can they edit our workspace?",
    "Viewers can read reports but cannot change settings.",
  ],
  [
    "Can I schedule it every month?",
    "Choose Monthly in the report's Delivery settings.",
  ],
];

const demoRequests = [
  [
    "Recover account access",
    "I lost my phone. How can I sign in?",
    "Use a recovery code, then enroll your new device in Security settings.",
  ],
  [
    "Correct a billing address",
    "Can I change the address on my next invoice?",
    "Update the billing profile before the next renewal.",
  ],
  [
    "Invite a teammate",
    "How do I give our new analyst read access?",
    "Invite them from Members and select the Viewer role.",
  ],
  [
    "Export a report",
    "Where can I download last month's usage?",
    "Choose Last month on the Usage page and select Export CSV.",
  ],
];

export const buildAgentsMvpFixture = (
  ctx: ScenarioContext,
  params: Record<string, string | number | boolean>,
  dayStart = utcDayStartMs(),
) => {
  const startedAt = Date.now();
  const anchor = String(params["reference-date"] ?? "");
  const referenceDay = anchor ? Date.parse(`${anchor}T00:00:00Z`) : dayStart;
  if (
    anchor &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(anchor) ||
      !Number.isFinite(referenceDay) ||
      new Date(referenceDay).toISOString().slice(0, 10) !== anchor ||
      referenceDay > utcDayStartMs())
  )
    throw new SeedError(
      "--reference-date must be a valid UTC date no later than today",
    );
  const days = params.days as number;
  const extraAgents = params["extra-agents"] as number;
  const withV4 = params.v4 as boolean;
  const activityPerDay = Number(params["activity-per-day"] ?? 0);
  if (
    !Number.isInteger(activityPerDay) ||
    activityPerDay < 0 ||
    activityPerDay > 1000
  )
    throw new SeedError(
      "--activity-per-day must be an integer between 0 and 1000",
    );
  const workflowsPerDay = Number(params["workflows-per-day"] ?? 0);
  if (
    !Number.isInteger(workflowsPerDay) ||
    workflowsPerDay < 0 ||
    workflowsPerDay > 1000
  )
    throw new SeedError(
      "--workflows-per-day must be an integer between 0 and 1000",
    );
  if (!Number.isInteger(days) || days < 1 || days > 30) {
    throw new SeedError("--days must be an integer between 1 and 30");
  }
  if (!Number.isInteger(extraAgents) || extraAgents < 0 || extraAgents > 200) {
    throw new SeedError("--extra-agents must be an integer between 0 and 200");
  }

  const showcase = params.showcase === true;
  if (
    showcase &&
    (extraAgents || params["relations-demo"] || params["mvp-cases"])
  ) {
    throw new SeedError(
      "--showcase cannot be combined with --extra-agents, --relations-demo or --mvp-cases",
    );
  }
  const writtenAt = Date.now();
  const traceShapes = showcase ? [] : shapes();
  for (let index = 0; index < extraAgents; index++) {
    const name = `Assistant ${String(index + 1).padStart(3, "0")}`;
    traceShapes.push({
      key: `extra-${index}`,
      nodes: [
        runNode("run", null, name, index % 3, 0, 1500),
        generation("model", "run", identity(name, (index + 1) % 3), 100, 1400),
      ],
    });
  }

  const traces = [];
  const scores = [];
  const sessions = new Map<string, Date>();
  let firstConversation: string | undefined;
  const traceTimestamps: number[] = [];
  const observations: ObservationRecordInsertType[] = [];
  for (let day = 0; day < days; day++) {
    const dayShapes = [
      ...traceShapes,
      ...(showcase && day === 0
        ? relationsDemoShapes().filter(({ key }) =>
            [
              "relations-support-0",
              "relations-policy-0",
              "relations-siblings",
            ].includes(key),
          )
        : []),
      ...activityShapes(
        ctx.seed,
        day,
        referenceDay - (day + 1) * DAY_MS,
        days,
        showcase ? activityPerDay || 64 : activityPerDay,
        showcase,
      ),
      ...workflowShapes(
        ctx.seed,
        day,
        referenceDay - (day + 1) * DAY_MS,
        days,
        showcase ? workflowsPerDay || 120 : workflowsPerDay,
      ),
      ...(day === 0 && params["relations-demo"] === true
        ? relationsDemoShapes()
        : []),
      ...(day === 0 && params["mvp-cases"] === true
        ? [inferredBucketCase()]
        : []),
    ];
    // Pair consecutive turns within each hour without moving any event keys.
    if (showcase) dayShapes.sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
    const turns = new Map<number, number>();
    for (const [shapeIndex, shape] of dayShapes.entries()) {
      const traceId = `${ctx.idPrefix}-d${day}-${showcase ? "demo-" : ""}${shape.key}`;
      const hour = Math.floor((shape.at ?? 0) / 3_600_000);
      const turn = turns.get(hour) ?? 0;
      turns.set(hour, turn + 1);
      const pair = Math.floor(turn / 2);
      const sample = (day * 24 + hour) * 2000 + pair;
      const topic = jitter(ctx.seed, sample, demoRequests.length - 1);
      const [title, ...initial] = demoRequests[topic];
      const [question, response] = turn % 2 ? followUps[topic] : initial;
      const sessionId = `${ctx.idPrefix}-support-${day}-${hour}-${pair}`;
      const failed = shape.nodes[0].error === true;
      const answer = failed ? "Lookup timed out. Please try again." : response;
      const version = day < 3 ? 2 : 1;
      const timestamp =
        referenceDay -
        (day + 1) * DAY_MS +
        (shape.at ??
          10 * 3_600_000 +
            shapeIndex * 60_000 +
            jitter(ctx.seed, day * 300 + shapeIndex, 5000));
      if (showcase) {
        if (!sessions.has(sessionId))
          sessions.set(sessionId, new Date(timestamp));
        if (turn % 2 && !firstConversation) firstConversation = sessionId;
        scores.push(
          createTraceScore({
            id: `${traceId}-resolution`,
            trace_id: traceId,
            project_id: ctx.projectId,
            environment: ctx.environment,
            name: "Request completed",
            timestamp,
            data_type: "BOOLEAN",
            value: failed ? 0 : 1,
            string_value: failed ? "False" : "True",
            source: "API",
            comment: failed ? "Lookup timed out" : null,
            metadata: {},
            created_at: writtenAt,
            updated_at: writtenAt,
            event_ts: writtenAt,
          }),
        );
      }
      const defaultUser = day % 2 === 0 ? "synthetic-alex" : "synthetic-sam";
      const trace = createTrace({
        id: traceId,
        project_id: ctx.projectId,
        environment: ctx.environment,
        name: showcase ? title : (shape.title ?? `agents: ${shape.key}`),
        timestamp,
        user_id: showcase
          ? `member-${100 + jitter(ctx.seed, sample + 6000000, 79)}`
          : defaultUser,
        session_id: showcase ? sessionId : null,
        release: showcase ? `support-v${version}` : "agents-seed-1",
        version: showcase ? String(version) : "1",
        tags: showcase
          ? [
              "support",
              ["security", "billing", "workspace", "reporting"][topic],
              failed ? "timeout" : "resolved",
            ]
          : ["seed", "agents-mvp", shape.key],
        public: false,
        bookmarked: false,
        metadata: {
          scenario: "agents-mvp",
          fixture: shape.fixture ?? shape.key,
        },
        input: JSON.stringify({
          task: showcase ? question : "Summarize the synthetic policy guide.",
        }),
        output: JSON.stringify({
          result: showcase ? answer : "Synthetic reference summary.",
        }),
        created_at: writtenAt,
        updated_at: writtenAt,
        event_ts: writtenAt,
      });
      traces.push(trace);
      traceTimestamps.push(timestamp);
      const reply = showcase
        ? shape.nodes
            .filter((node) => node.type === "GENERATION")
            .sort((a, b) => b.end - a.end)[0]
        : undefined;
      const byKey = new Map(shape.nodes.map((node) => [node.key, node]));
      for (const [nodeIndex, node] of shape.nodes.entries()) {
        // The local dev-table rebuild preserves metadata but omits scope_name.
        const agent = agentOf(node, byKey);
        const metadata =
          showcase && agent && node.metadata[OPERATION] === "invoke_agent"
            ? { [NAME_KEYS[0]]: agent, [OPENINFERENCE_KIND]: "AGENT" }
            : node.metadata;
        const usageInput =
          node.usageInput ??
          200 + jitter(ctx.seed, nodeIndex + shapeIndex * 50, 900);
        const usageOutput =
          node.usageOutput ??
          50 + jitter(ctx.seed, nodeIndex + shapeIndex * 70, 400);
        const paid =
          node.type === "GENERATION" && node.price === "paid"
            ? paidModel(ctx.seed, agent, `d${day}-${shape.key}-${node.key}`)
            : undefined;
        let modelName: string | null = null;
        if (node.type === "GENERATION")
          modelName =
            paid?.name ??
            (node.price === "free" ? FREE_MODEL : UNKNOWN_PRICE_MODEL);
        const prices = node.prices ?? {
          input: GEN_INPUT_PRICE,
          output: GEN_OUTPUT_PRICE,
        };
        const priceLevel = paid?.price ?? 1;
        const usage = generationUsageCost(usageInput, usageOutput, {
          input: prices.input * priceLevel,
          output: prices.output * priceLevel,
        });
        let providedCostDetails: Record<string, number> =
          usage.provided_cost_details;
        let costDetails: Record<string, number> = usage.cost_details;
        if (node.price === "unknown" || node.price === undefined) {
          providedCostDetails = {};
          costDetails = {};
        }
        if (node.price === "free") {
          providedCostDetails = { input: 0, output: 0 };
          costDetails = { input: 0, output: 0, total: 0 };
        }
        let totalCost = null;
        if (node.price === "paid") totalCost = usage.total_cost;
        if (node.price === "free") totalCost = 0;
        const isReply = node === reply;
        const result = node.error ? "Tool timeout" : response;
        observations.push(
          createObservation({
            id: `${traceId}-${node.key}`,
            trace_id: traceId,
            project_id: ctx.projectId,
            environment: ctx.environment,
            type: node.type,
            parent_observation_id: node.parent
              ? `${traceId}-${node.parent}`
              : null,
            name: node.name,
            start_time: timestamp + node.start,
            end_time: timestamp + node.end,
            completion_start_time:
              node.type === "GENERATION" ? timestamp + node.start + 90 : null,
            level: node.error ? "ERROR" : "DEFAULT",
            status_message: node.error ? "Synthetic tool timeout" : null,
            version: null,
            input: JSON.stringify(
              isReply
                ? [
                    { role: "system", content: replyInstructions[version - 1] },
                    { role: "user", content: question },
                  ]
                : {
                    task: showcase ? question : "Read the synthetic reference.",
                  },
            ),
            output: JSON.stringify(
              isReply
                ? { role: "assistant", content: answer }
                : {
                    result: showcase ? result : "Synthetic result.",
                  },
            ),
            metadata: {
              scenario: "agents-mvp",
              fixture: shape.fixture ?? shape.key,
              ...metadata,
            },
            provided_model_name: modelName,
            internal_model_id: null,
            model_parameters: "{}",
            provided_usage_details:
              node.type === "GENERATION" ? usage.provided_usage_details : {},
            usage_details:
              node.type === "GENERATION" ? usage.usage_details : {},
            provided_cost_details: providedCostDetails,
            cost_details: costDetails,
            total_cost: totalCost,
            prompt_id: null,
            prompt_name: isReply ? replyPrompt : null,
            prompt_version: isReply ? version : null,
            created_at: writtenAt,
            updated_at: writtenAt,
            event_ts: writtenAt,
          }),
        );
      }
    }
  }

  const traceById = new Map(traces.map((trace) => [trace.id, trace]));
  const events = withV4
    ? [
        ...traces.map(traceToEvent),
        ...observations.flatMap((observation) => {
          const trace = observation.trace_id
            ? traceById.get(observation.trace_id)
            : undefined;
          if (!trace) return [];
          const scope = observation.metadata?.["scope.name"];
          return [
            {
              ...observationToEvent(observation, trace),
              scope_name: typeof scope === "string" ? scope : null,
            },
          ];
        }),
      ]
    : [];
  const traceIds = traces.map((trace) => trace.id);
  const firstTraceId = traces[0].id;
  const sessionIds = Array.from(sessions.keys());
  if (firstConversation) {
    sessionIds.splice(sessionIds.indexOf(firstConversation), 1);
    sessionIds.unshift(firstConversation);
  }
  const scopedRunsLink = (traceId: string, from: number) => {
    const query = new URLSearchParams({
      agent: "Researcher",
      tab: "runs",
      dateRange: `${from}-${referenceDay - 1}`,
      filter: encodeFiltersGeneric([
        { column: "traceId", type: "string", operator: "=", value: traceId },
      ]),
    });
    return `${ctx.baseUrl}/project/${ctx.projectId}/agents?${query}`;
  };
  const summary: SeedSummary = {
    scenario: "agents-mvp",
    target: "clickhouse",
    params: {
      ...params,
      "reference-date": new Date(referenceDay).toISOString().slice(0, 10),
    },
    projectId: ctx.projectId,
    environment: ctx.environment,
    traceIds,
    sessionIds,
    counts: {
      ...(showcase ? { sessions: sessions.size, scores: scores.length } : {}),
      traces: traces.length,
      observations: observations.length,
      events: events.length,
      splitAliasRows: showcase ? 0 : days * 6,
      overlappingRows: observations.filter(
        (row) =>
          NAME_KEYS.filter((key) => row.metadata?.[key]).length >= 2 &&
          new Set(NAME_KEYS.map((key) => row.metadata?.[key]).filter(Boolean))
            .size === 1,
      ).length,
      conflictingRows: observations.filter(
        (row) =>
          new Set(NAME_KEYS.map((key) => row.metadata?.[key]).filter(Boolean))
            .size > 1,
      ).length,
      unknownPriceRows: observations.filter(
        (row) => row.provided_model_name === UNKNOWN_PRICE_MODEL,
      ).length,
      zeroPriceRows: observations.filter(
        (row) => row.provided_model_name === FREE_MODEL,
      ).length,
      activityTraces: traces.filter(
        (trace) => trace.metadata?.fixture === "activity",
      ).length,
      workflowTraces: traces.filter(
        (trace) => trace.metadata?.fixture === "workflow",
      ).length,
      missingParentTraces:
        (showcase ? 0 : days) + (params["relations-demo"] === true ? 1 : 0),
      siblingExecutions:
        (showcase ? 3 : days * 3) + (params["relations-demo"] === true ? 3 : 0),
      mvpCaseTraces: params["mvp-cases"] === true ? 1 : 0,
      relationsDemoTraces: traces.filter(
        (trace) => trace.metadata?.fixture === "relations-demo",
      ).length,
    },
    verified: {},
    links: [
      `${ctx.baseUrl}/project/${ctx.projectId}/agents`,
      ...(showcase
        ? [
            `${ctx.baseUrl}/project/${ctx.projectId}/agents?agent=Support%20triage`,
            `${ctx.baseUrl}/project/${ctx.projectId}/agents?agent=Help%20center`,
            sessionLink(ctx, sessionIds[0]),
            traceLink(
              ctx,
              `${ctx.idPrefix}-d0-demo-relations-support-0`,
              traceTimestamps[
                traceIds.indexOf(`${ctx.idPrefix}-d0-demo-relations-support-0`)
              ],
            ),
          ]
        : [
            `${ctx.baseUrl}/project/${ctx.projectId}/agents?agent=${encodeURIComponent("Policy desk")}`,
            `${traceLink(ctx, firstTraceId, traceTimestamps[0])}&observation=${encodeURIComponent(`${firstTraceId}-researcher`)}`,
            traceLink(
              ctx,
              `${ctx.idPrefix}-d0-sibling-executions`,
              traceTimestamps[2],
            ),
            traceLink(
              ctx,
              `${ctx.idPrefix}-d0-boundary-only`,
              traceTimestamps[3],
            ),
          ]),
      ...(params["relations-demo"] === true
        ? [
            `${ctx.baseUrl}/project/${ctx.projectId}/agents?dateRange=${referenceDay - 5 * 60_000}-${referenceDay - 1}`,
            `${traceLink(ctx, `${ctx.idPrefix}-d0-relations-support-0`, referenceDay - 4 * 60_000)}&observation=${encodeURIComponent(`${ctx.idPrefix}-d0-relations-support-0-researcher`)}`,
          ]
        : []),
      ...(params["mvp-cases"] === true
        ? [
            `${ctx.baseUrl}/project/${ctx.projectId}/agents?agent=Researcher&tab=runs&dateRange=${referenceDay - 2 * DAY_MS}-${referenceDay - 1}`,
            `${traceLink(ctx, `${ctx.idPrefix}-d0-inferred-two-buckets`, referenceDay - DAY_MS - 10_000)}&observation=${encodeURIComponent(`${ctx.idPrefix}-d0-inferred-two-buckets-research-0`)}`,
            scopedRunsLink(
              `${ctx.idPrefix}-d0-sibling-executions`,
              referenceDay - DAY_MS,
            ),
            scopedRunsLink(
              `${ctx.idPrefix}-d0-inferred-two-buckets`,
              referenceDay - 2 * DAY_MS,
            ),
          ]
        : []),
    ],
    dryRun: ctx.dryRun,
    durationMs: Date.now() - startedAt,
  };
  return { summary, traces, observations, events, sessions, scores };
};

type AgentsFixture = ReturnType<typeof buildAgentsMvpFixture>;

async function writeSessions(
  ctx: ScenarioContext,
  sessions: AgentsFixture["sessions"],
) {
  await prisma.traceSession.createMany({
    data: Array.from(sessions, ([id, createdAt]) => ({
      id,
      createdAt,
      projectId: ctx.projectId,
      environment: ctx.environment,
    })),
    skipDuplicates: true,
  });
}

async function writeReplyPrompts(ctx: ScenarioContext) {
  const ids = new Map<number, string>();
  for (const [index, instructions] of replyInstructions.entries()) {
    const key = {
      projectId: ctx.projectId,
      name: replyPrompt,
      version: index + 1,
    };
    const prompt = await prisma.prompt.upsert({
      where: { projectId_name_version: key },
      update: {},
      create: {
        ...key,
        createdBy: "seed",
        type: "chat",
        tags: ["support"],
        labels: index === 1 ? ["latest", "production"] : [],
        prompt: [
          { role: "system", content: instructions },
          { role: "user", content: "{{question}}" },
        ],
      },
    });

    ids.set(key.version, prompt.id);
  }
  return ids;
}

async function queueTimeoutExamples(
  ctx: ScenarioContext,
  traces: AgentsFixture["traces"],
) {
  if (ctx.projectId !== "7a88fb47-b4e2-43b8-a06c-a5ce950dc53a") return;
  const projectId = ctx.projectId;
  // The development reset seeds traces before the Postgres examples configure scoring.
  const queue = await prisma.annotationQueue.upsert({
    where: { projectId_name: { projectId, name: "Default" } },
    create: { projectId, name: "Default", description: "Default queue" },
    update: {},
    select: { id: true },
  });
  const failed = traces
    .filter((trace) => trace.tags?.includes("timeout"))
    .slice(0, 8);
  const items = failed.map((trace) => ({
    id: `${projectId}-${trace.id}-review`,
    projectId,
    queueId: queue.id,
    objectType: "TRACE" as const,
    objectId: trace.id,
  }));
  if (items.length > 0) {
    await prisma.annotationQueueItem.createMany({
      data: items,
      skipDuplicates: true,
    });

    return `${ctx.baseUrl}/project/${projectId}/annotation-queues/${queue.id}/items/${items[0].id}`;
  }
}

async function writeFixture(
  ctx: ScenarioContext,
  fixture: AgentsFixture,
  showcase: boolean,
) {
  const { sessions, observations, events, scores, traces } = fixture;
  ctx.log(
    `writing ${traces.length} traces and ${observations.length} observations`,
  );
  const prompts = showcase ? await writeReplyPrompts(ctx) : undefined;
  function withPrompt<
    T extends { prompt_name?: string | null; prompt_version?: number | null },
  >(row: T): T {
    const id =
      row.prompt_name === replyPrompt && row.prompt_version != null
        ? prompts?.get(row.prompt_version)
        : undefined;
    return id ? { ...row, prompt_id: id } : row;
  }
  if (showcase) {
    await writeSessions(ctx, sessions);
    for (const batch of chunk(scores, 1000)) await createScoresCh(batch);
  }
  for (const batch of chunk(traces, 1000)) await createTracesCh(batch);
  for (const batch of chunk(observations, 1000))
    await createObservationsCh(batch.map(withPrompt));
  for (const batch of chunk(events, 500))
    await createEventsCh(batch.map(withPrompt));
  if (showcase) return queueTimeoutExamples(ctx, traces);
}

const run = async (
  ctx: ScenarioContext,
  params: Record<string, string | number | boolean>,
): Promise<SeedSummary> => {
  const startedAt = Date.now();
  const fixture = buildAgentsMvpFixture(ctx, params);
  const { summary, traces, observations, events, scores, sessions } = fixture;
  if (ctx.dryRun) return summary;
  const withV4 = params.v4 as boolean;
  const traceIds = summary.traceIds;
  const queueLink =
    params["verify-only"] === true
      ? undefined
      : await writeFixture(ctx, fixture, params.showcase === true);

  // Fixture span IDs include their trace ID, so disjoint trace batches also have disjoint span IDs.
  const countFixtureRows = async (
    table: string,
    where: string,
    expression: string,
  ) => {
    let total = 0;
    for (const ids of chunk(traceIds, 200))
      total += await countRows(
        table,
        where,
        { projectId: ctx.projectId, traceIds: ids },
        expression,
      );
    return total;
  };
  const where =
    "project_id = {projectId: String} AND trace_id IN {traceIds: Array(String)}";
  summary.verified.traces = await countFixtureRows(
    "traces",
    "project_id = {projectId: String} AND id IN {traceIds: Array(String)}",
    "uniqExact(id)",
  );
  summary.verified.observations = await countFixtureRows(
    "observations",
    where,
    "uniqExact(id)",
  );
  if (withV4) {
    // On a re-seed the same span may still have old labels pending a background merge.
    const currentEvents = "events_full FINAL";
    summary.verified.events = await countFixtureRows(
      currentEvents,
      where,
      "uniqExact(span_id)",
    );
    summary.verified.splitAliasRows = await countFixtureRows(
      currentEvents,
      `${where} AND metadata_values[indexOf(metadata_names, 'fixture')] = 'split-aliases' AND parent_span_id != ''`,
      "uniqExact(span_id)",
    );
    const aliasValues = NAME_KEYS.map(
      (key) => `metadata_values[indexOf(metadata_names, '${key}')]`,
    );
    const nonemptyNames = `arrayFilter(value -> value != '', [${aliasValues.join(", ")}])`;
    summary.verified.overlappingRows = await countFixtureRows(
      currentEvents,
      `${where} AND length(${nonemptyNames}) >= 2 AND length(arrayDistinct(${nonemptyNames})) = 1`,
      "uniqExact(span_id)",
    );
    summary.verified.conflictingRows = await countFixtureRows(
      currentEvents,
      `${where} AND length(arrayDistinct(${nonemptyNames})) > 1`,
      "uniqExact(span_id)",
    );
    summary.verified.unknownPriceRows = await countFixtureRows(
      currentEvents,
      `${where} AND type = 'GENERATION' AND provided_model_name = '${UNKNOWN_PRICE_MODEL}' AND length(cost_details) = 0`,
      "uniqExact(span_id)",
    );
    summary.verified.zeroPriceRows = await countFixtureRows(
      currentEvents,
      `${where} AND type = 'GENERATION' AND provided_model_name = '${FREE_MODEL}' AND mapContains(cost_details, 'total') AND cost_details['total'] = 0`,
      "uniqExact(span_id)",
    );
  }
  if (params.showcase) {
    summary.verified.sessions = await prisma.traceSession.count({
      where: { projectId: ctx.projectId, id: { in: summary.sessionIds } },
    });
    summary.verified.scores = await countFixtureRows(
      "scores",
      `${where} AND name = 'Request completed'`,
      "uniqExact(id)",
    );
  }
  const expected = {
    ...(params.showcase
      ? { sessions: sessions.size, scores: scores.length }
      : {}),
    traces: traces.length,
    observations: observations.length,
    ...(withV4
      ? {
          events: events.length,
          splitAliasRows: summary.counts.splitAliasRows,
          overlappingRows: summary.counts.overlappingRows,
          conflictingRows: summary.counts.conflictingRows,
          unknownPriceRows: summary.counts.unknownPriceRows,
          zeroPriceRows: summary.counts.zeroPriceRows,
        }
      : {}),
  };
  for (const [key, count] of Object.entries(expected)) {
    if (summary.verified[key] !== count) {
      throw new SeedError(
        `Readback mismatch: expected ${count} ${key}, found ${summary.verified[key]}`,
      );
    }
  }
  return {
    ...summary,
    links: queueLink ? [...summary.links, queueLink] : summary.links,
    durationMs: Date.now() - startedAt,
  };
};

export const agentsMvpScenario: ScenarioDefinition = {
  name: "agents-mvp",
  description:
    "Exact agent-name aliases, propagated and boundary-only names, overlapping/conflicting identities, repeated and nested executions, sibling/missing-parent controls, paid/unknown/free models. v4 on by default.",
  supportsV4: true,
  flags: [
    {
      flag: "days",
      type: "number",
      default: 7,
      description: "completed UTC days of activity (1–30)",
    },
    {
      flag: "extra-agents",
      type: "number",
      default: 0,
      description: "additional named agents for viewport scheduling (0–200)",
    },
    {
      flag: "activity-per-day",
      type: "number",
      default: 0,
      description:
        "nominal positive executions per completed day, with hourly/weekday variation (0–1000; direct seed only)",
    },
    {
      flag: "workflows-per-day",
      type: "number",
      default: 0,
      description:
        "nominal multi-agent handoff traces per completed day, with hourly/weekday variation (0–1000; direct seed only)",
    },
    {
      flag: "showcase",
      type: "boolean",
      default: false,
      description:
        "seed the default demo with handoffs and traces without recorded starts (direct seed only)",
    },
    {
      flag: "relations-demo",
      type: "boolean",
      default: false,
      description:
        "add eight recent handoff, parallel and negative-control traces (direct seed only)",
    },
    {
      flag: "mvp-cases",
      type: "boolean",
      default: false,
      description:
        "add one named-only two-agent trace across completed UTC-day buckets",
    },
    {
      flag: "verify-only",
      type: "boolean",
      default: false,
      description:
        "verify existing fixture IDs without writing; reuse the original --reference-date and parameters",
    },
    {
      flag: "reference-date",
      type: "string",
      default: "",
      description:
        "UTC fixture anchor YYYY-MM-DD (default today); preserves timestamps across reruns",
    },
    {
      flag: "v4",
      type: "boolean",
      default: true,
      description: "mirror into v4 events tables",
    },
  ],
  run,
};
