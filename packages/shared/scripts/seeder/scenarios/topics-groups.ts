import { prisma } from "../../../src/db";
import {
  createTrace,
  createObservation,
  createTracesCh,
  createObservationsCh,
  createEventsCh,
} from "../../../src/server";
import {
  createTopicRun,
  ensureDefaultTopicFacets,
  listTopicRules,
  saveTopicRule,
  writeTopicAssignments,
  writeTopicSummaries,
} from "../../../src/server/topics";
import type {
  TopicAssignment,
  TopicDefinition,
  TopicSummary,
} from "../../../src/topics";
import { TOPICS_MIN_EMBEDDING_DIMENSIONS } from "../../../src/topics";
import { saveSeedCostRun } from "./topics-cost-snapshots";
import { observationToEvent, traceToEvent } from "./event-mirror";
import { jitter, Rng, utcDayStartMs } from "./rng";
import { ScenarioDefinition, SeedError } from "./types";
import { countRows } from "./verify";

type SeedGroup = { name: string; share: number; topics: string[] };
type SeedFacet = {
  key: string;
  facetName: string;
  /** Groups are parent topics, category labels, or (flat) one ungrouped topic each. */
  kind: "parent" | "label" | "flat";
  /** Labels hidden by default in the facet's display settings. */
  hiddenLabels: string[];
  /** Share of traces the facet applies to, all by default. The rest get a not_applicable summary and no assignment. */
  applicableShare?: number;
  groups: SeedGroup[];
};

const RULE_NAME = "Seed: grouped topics";
const TAG = "topics-groups";
const EMBEDDING_MODEL = "text-embedding-3-small";
const OUTLIER_SHARE = 0.05;
const BATCH = 2_000;

// Intent: generated parent topics, each over ~14 leaf topics.
const INTENT_AREAS: [string, string[]][] = [
  [
    "Billing and invoices",
    [
      "duplicate charges",
      "invoice copies",
      "VAT details on invoices",
      "refund requests",
      "failed card payments",
      "switching to annual billing",
      "credit notes",
    ],
  ],
  [
    "Account access",
    [
      "password resets",
      "two-factor codes",
      "locked accounts",
      "changing the account email",
      "SSO sign-in",
      "session timeouts",
      "deleting an account",
    ],
  ],
  [
    "Team and permissions",
    [
      "inviting teammates",
      "role changes",
      "transferring workspace ownership",
      "seat limits",
      "guest access",
      "removing former employees",
      "audit log access",
    ],
  ],
  [
    "Orders and shipping",
    [
      "order tracking",
      "changing a delivery address",
      "missing parcels",
      "split shipments",
      "customs fees",
      "express delivery options",
      "delivery time windows",
    ],
  ],
  [
    "Returns and exchanges",
    [
      "return labels",
      "exchange for another size",
      "damaged items",
      "refund timelines",
      "return windows",
      "store credit",
      "warranty claims",
    ],
  ],
  [
    "Product recommendations",
    [
      "choosing a laptop",
      "comparing running shoes",
      "gift ideas",
      "budget alternatives",
      "bundle offers",
      "compatible accessories",
      "size guidance",
    ],
  ],
  [
    "API and integrations",
    [
      "webhook retries",
      "API rate limits",
      "OAuth scopes",
      "SDK installation",
      "pagination",
      "API key rotation",
      "sandbox environments",
    ],
  ],
  [
    "Data export and reporting",
    [
      "CSV exports",
      "scheduled reports",
      "dashboard filters",
      "warehouse syncs",
      "custom metrics",
      "report sharing",
      "timezone handling in reports",
    ],
  ],
  [
    "Writing assistance",
    [
      "rewriting emails",
      "summarizing documents",
      "translating messages",
      "fixing grammar",
      "tone adjustments",
      "drafting blog posts",
      "shortening text",
    ],
  ],
  [
    "Coding help",
    [
      "debugging TypeScript errors",
      "writing SQL queries",
      "regex patterns",
      "unit test setup",
      "dependency conflicts",
      "Docker builds",
      "Python packaging",
    ],
  ],
  [
    "Travel planning",
    [
      "booking flights",
      "hotel cancellations",
      "visa requirements",
      "itineraries",
      "train connections",
      "travel insurance",
      "rental cars",
    ],
  ],
  [
    "Health and fitness",
    [
      "workout plans",
      "meal planning",
      "sleep routines",
      "running pace",
      "stretching routines",
      "calorie tracking",
      "injury recovery",
    ],
  ],
  [
    "Home and appliances",
    [
      "dishwasher error codes",
      "smart thermostat setup",
      "washing machine noise",
      "router placement",
      "light bulb compatibility",
      "vacuum maintenance",
      "oven cleaning",
    ],
  ],
  [
    "Learning and education",
    [
      "exam preparation",
      "explaining math concepts",
      "language practice",
      "essay feedback",
      "study schedules",
      "course recommendations",
      "citation formats",
    ],
  ],
  [
    "Legal and compliance",
    [
      "privacy policy questions",
      "data deletion requests",
      "terms of service",
      "GDPR requests",
      "contract templates",
      "cookie consent",
      "data processing agreements",
    ],
  ],
];

const INTENT_TEMPLATES = [
  (subject: string) => capitalize(subject),
  (subject: string) => `Troubleshooting ${subject}`,
];

// Sentiment and Outcome use the category labels of their next catalog version.
const SUBJECTS = [
  "slow responses",
  "billing errors",
  "repeated failed edits",
  "ignored instructions",
  "lost work",
  "clarifying questions",
  "hallucinated references",
  "export failures",
  "search results",
  "onboarding",
  "the mobile app",
  "pricing changes",
  "support handoffs",
  "code suggestions",
  "translations",
  "summaries",
  "report accuracy",
  "notification spam",
  "login problems",
  "dashboard speed",
  "file uploads",
  "calendar sync",
  "voice input",
  "image generation",
  "data imports",
  "chart rendering",
  "plan limits",
  "refund handling",
  "delivery estimates",
  "recommendations",
  "formatting",
  "tool calls",
  "long documents",
  "meeting notes",
  "email drafts",
  "spreadsheet formulas",
  "API errors",
  "permissions",
  "account recovery",
  "team invites",
  "price comparisons",
  "itinerary changes",
  "workout plans",
  "study help",
  "legal wording",
  "privacy settings",
  "retries",
  "context length",
  "follow-up answers",
  "citations",
];

const SENTIMENT: [string, number, ((subject: string) => string)[]][] = [
  [
    "Negative",
    0.3,
    [(s) => `Frustration with ${s}`, (s) => `Complaints about ${s}`],
  ],
  [
    "Positive",
    0.2,
    [(s) => `Praise for ${s}`, (s) => `Thanks after fixed ${s}`],
  ],
  [
    "Neutral",
    0.4,
    [(s) => `Plain questions about ${s}`, (s) => `Routine requests on ${s}`],
  ],
];

const OUTCOME: [string, number, ((subject: string) => string)[]][] = [
  ["Not supported", 0.08, [(s) => `Unsupported request about ${s}`]],
  ["Partial", 0.14, [(s) => `Partial answer on ${s}`]],
  ["Needs input", 0.12, [(s) => `Waiting for details on ${s}`]],
  ["Unconfirmed", 0.1, [(s) => `Unconfirmed action on ${s}`]],
  [
    "Completed",
    0.44,
    [(s) => `Resolved ${s}`, (s) => `Answered question on ${s}`],
  ],
  ["Not completed", 0.12, [(s) => `Gave up on ${s}`]],
];

// Issues: a few ungrouped topics on the traces where something went wrong.
const ISSUES_SHARE = 0.3;
const ISSUES: [string, number][] = [
  ["Wrong or outdated answer", 0.28],
  ["Tool call failed", 0.2],
  ["Missing context", 0.18],
  ["Slow response", 0.14],
  ["Ignored instructions", 0.1],
  ["Policy refusal", 0.06],
  ["Lost conversation state", 0.04],
];

const FACETS: SeedFacet[] = [
  {
    key: "intent",
    facetName: "Intent",
    kind: "parent",
    hiddenLabels: [],
    groups: INTENT_AREAS.map(([name, subjects], index) => ({
      name,
      share: 1 / (index + 3),
      topics: subjects.flatMap((subject) =>
        INTENT_TEMPLATES.map((template) => template(subject)),
      ),
    })),
  },
  labelFacet("sentiment", "Sentiment", SENTIMENT, ["Neutral"]),
  labelFacet("outcome", "Outcome", OUTCOME, ["Completed"]),
  {
    key: "issues",
    facetName: "Issues",
    kind: "flat",
    hiddenLabels: [],
    applicableShare: ISSUES_SHARE,
    groups: ISSUES.map(([name, share]) => ({ name, share, topics: [name] })),
  },
];

export const topicsGroupsScenario: ScenarioDefinition = {
  name: "topics-groups",
  description:
    "Dense grouped Topics maps on one live rule: Intent with ~200 topics under 15 generated parent topics, Sentiment and Outcome with ~200 topics under category labels (Neutral and Completed hidden by default), Issues with 7 ungrouped topics on ~30% of the traces. Needs Topics enabled and the topic hierarchy migrations. Makes no model calls.",
  supportsV4: true,
  flags: [
    {
      flag: "traces",
      type: "number",
      default: 10_000,
      description:
        "traces to seed; each gets one topic per facet, ~30% of them an Issues topic",
    },
  ],
  run: async (ctx, params) => {
    const startedAt = Date.now();
    const rng = new Rng(ctx.seed);
    const traceCount = Number(params.traces ?? 10_000);
    if (!Number.isInteger(traceCount) || traceCount < 100)
      throw new SeedError("--traces must be an integer of at least 100.");
    const dayStart = utcDayStartMs();
    const cohortFrom = dayStart - 7 * 86_400_000;
    const cohortTo = dayStart - 60 * 60 * 1000;
    const step = Math.floor((cohortTo - cohortFrom) / traceCount);
    const timestamps = Array.from(
      { length: traceCount },
      (_, index) => cohortFrom + index * step + jitter(ctx.seed, index, step),
    );
    const traceIds = timestamps.map(
      (_, index) => `${ctx.idPrefix}-g${index.toString().padStart(6, "0")}`,
    );
    const layouts = FACETS.map((facet) => layoutFacet(facet, traceCount, rng));
    const counts = {
      traces: traceCount,
      maps: FACETS.length,
      summaries: traceCount * FACETS.length,
      assignments: layouts.reduce((sum, layout) => sum + layout.applicable, 0),
    };
    const summary = {
      scenario: "topics-groups",
      target: "clickhouse" as const,
      params,
      projectId: ctx.projectId,
      environment: ctx.environment,
      traceIds: traceIds.slice(0, 20),
      sessionIds: [],
      counts,
      links: [`${ctx.baseUrl}/project/${ctx.projectId}/topics`],
      dryRun: ctx.dryRun,
    };
    if (ctx.dryRun)
      return { ...summary, verified: {}, durationMs: Date.now() - startedAt };

    const intent = layouts[0]!;
    const requests = traceIds.map((_, index) => {
      const topic = intent.topicOf[index];
      return topic === undefined
        ? `Request ${index + 1}: can you help with something unrelated to the product?`
        : `Request ${index + 1}: ${intent.names[topic]}.`;
    });
    ctx.log(`writing ${traceCount} traces with v4 events`);
    for (let start = 0; start < traceCount; start += BATCH) {
      const slice = traceIds.slice(start, start + BATCH);
      const traces = slice.map((id, offset) => {
        const index = start + offset;
        return createTrace({
          id,
          project_id: ctx.projectId,
          environment: ctx.environment,
          timestamp: timestamps[index],
          name: "assistant-request",
          session_id: null,
          user_id: `${ctx.idPrefix}-user-${index % 97}`,
          public: false,
          bookmarked: false,
          tags: ["seed", TAG],
          metadata: { scenario: TAG },
          input: JSON.stringify([{ role: "user", content: requests[index] }]),
          output: JSON.stringify([
            {
              role: "assistant",
              content: `Here is what I found: ${requests[index]}`,
            },
          ]),
          created_at: timestamps[index],
          updated_at: timestamps[index]! + 1800,
          event_ts: timestamps[index]! + 1800,
        });
      });
      const generations = traces.map((trace, offset) => {
        const time = timestamps[start + offset]!;
        return createObservation({
          id: `${trace.id}-generation`,
          project_id: ctx.projectId,
          trace_id: trace.id,
          environment: ctx.environment,
          parent_observation_id: null,
          type: "GENERATION",
          name: "answer",
          start_time: time + 50,
          end_time: time + 1700,
          completion_start_time: time + 300,
          created_at: time,
          updated_at: time + 1800,
          event_ts: time + 1800,
          input: trace.input,
          output: trace.output,
          metadata: {},
          status_message: null,
          provided_model_name: null,
          internal_model_id: null,
          model_parameters: "{}",
          prompt_id: null,
          prompt_name: null,
          prompt_version: null,
          provided_usage_details: {},
          usage_details: {},
          provided_cost_details: {},
          cost_details: {},
          total_cost: 0,
        });
      });
      await createTracesCh(traces);
      await createObservationsCh(generations);
      await createEventsCh(
        traces.flatMap((trace, offset) => [
          { ...traceToEvent(trace), end_time: generations[offset]!.updated_at },
          observationToEvent(generations[offset]!, trace),
        ]),
      );
    }

    const facets = await ensureDefaultTopicFacets(ctx.projectId);
    const facetRef = (name: string) => {
      const found = facets.find((item) => item.isBuiltIn && item.name === name);
      if (!found?.versions[0])
        throw new SeedError(`Built-in "${name}" facet not found.`);
      return { id: found.id, version: found.versions[0].version };
    };
    const refs = FACETS.map((facet) => facetRef(facet.facetName));
    for (const [index, facet] of FACETS.entries()) {
      if (facet.kind !== "label") continue;
      const settings = {
        clustering: { mode: "per_label" },
        display: { hiddenLabels: facet.hiddenLabels },
      };
      await prisma.facetEvaluatorOutputConfig.upsert({
        where: { evaluatorId: refs[index]!.id },
        create: {
          evaluatorId: refs[index]!.id,
          projectId: ctx.projectId,
          ...settings,
        },
        update: settings,
      });
    }
    const rule = await saveTopicRule({
      id: (await listTopicRules(ctx.projectId)).find(
        (item) => item.name === RULE_NAME,
      )?.id,
      projectId: ctx.projectId,
      name: RULE_NAME,
      filter: [
        {
          column: "tags",
          type: "arrayOptions",
          operator: "any of",
          value: [TAG],
        },
      ],
      facetIds: refs.map((ref) => ref.id),
    });

    const geometry = {
      embeddingModel: EMBEDDING_MODEL,
      dimensions: TOPICS_MIN_EMBEDDING_DIMENSIONS,
    };
    const config = {
      timeRange: {
        from: new Date(cohortFrom).toISOString(),
        to: new Date(cohortTo).toISOString(),
      },
      ...geometry,
    };
    const createdAt = new Date().toISOString();
    const definitionCreatedAt = new Date(dayStart).toISOString();
    // Run ids are unique across projects, so the default prefix alone would collide.
    const runPrefix = `${ctx.idPrefix}-${ctx.projectId}-groups`;
    const runIds = FACETS.map((facet) => `${runPrefix}-${facet.key}`);
    await prisma.topicClusteringRun.deleteMany({
      where: { projectId: ctx.projectId, id: { in: runIds } },
    });
    const source = (index: number) => ({
      traceId: traceIds[index]!,
      sessionId: null,
      projectId: ctx.projectId,
      environment: ctx.environment,
      traceName: "assistant-request",
      unitStartTime: new Date(timestamps[index]!).toISOString(),
    });

    for (const [f, facet] of FACETS.entries()) {
      const layout = layouts[f]!;
      const ref = refs[f]!;
      const runId = runIds[f]!;
      const groupIds = facet.groups.map((_, g) => `${runId}-group-${g}`);
      const leafDefinitions: TopicDefinition[] = layout.names.map((name, k) => {
        const g = layout.groupOfTopic[k]!;
        return {
          topicVersionId: `${runId}-topic-${k}-${geometry.dimensions}d`,
          projectId: ctx.projectId,
          topicId: `${runId}-topic-${k}`,
          createdByRunId: runId,
          createdAt: definitionCreatedAt,
          labels: facet.kind === "label" ? [facet.groups[g]!.name] : [],
          name,
          description:
            facet.kind === "flat"
              ? `Runs with this problem: ${name.toLowerCase()}.`
              : `${facet.groups[g]!.name}: ${name.toLowerCase()}.`,
          centroid: unit(k),
          radius: 0.4,
          representativeSummaries: [],
          metadata: {},
          ...(facet.kind === "parent" && { parentTopicId: groupIds[g] }),
        };
      });
      const parentDefinitions: TopicDefinition[] =
        facet.kind === "parent"
          ? facet.groups.map((group, g) => ({
              topicVersionId: `${groupIds[g]}-${geometry.dimensions}d`,
              projectId: ctx.projectId,
              topicId: groupIds[g]!,
              createdByRunId: runId,
              createdAt: definitionCreatedAt,
              labels: [],
              name: group.name,
              description: `Requests about ${group.name.toLowerCase()}.`,
              centroid: unit(g),
              radius: 0.8,
              representativeSummaries: [],
              metadata: {},
              type: "parent" as const,
            }))
          : [];

      const summaries: TopicSummary[] = traceIds.map((_, index) => {
        const k = layout.topicOf[index];
        const applies = layout.applies[index]!;
        const text =
          k === undefined
            ? `Unrelated request ${index + 1}.`
            : `${layout.names[k]}: ${requests[index]}`;
        return {
          ...source(index),
          facetId: ref.id,
          facetVersion: ref.version,
          triggerType: "rule",
          ruleIds: [rule.id],
          executionId: null,
          state: applies ? "complete" : "not_applicable",
          summary: applies ? text : "",
          embedding: applies ? embedding(k ?? layout.names.length, rng) : [],
          transcriptId: traceIds[index]!,
          transcriptVersion: "seed",
          transcriptBytes: 0,
          summaryModel: "seed-summary",
          embeddingModel: EMBEDDING_MODEL,
          providedUsageDetails: {},
          usageDetails: {},
          providedCostDetails: {},
          costDetails: {},
          createdAt,
          metadata: {},
        };
      });
      ctx.log(`writing ${facet.facetName} summaries`);
      for (let start = 0; start < summaries.length; start += BATCH)
        await writeTopicSummaries(summaries.slice(start, start + BATCH));

      await createTopicRun({
        id: runId,
        projectId: ctx.projectId,
        facetId: ref.id,
        facetVersion: ref.version,
        ruleId: rule.id,
        config,
      });
      await saveSeedCostRun({
        id: runId,
        projectId: ctx.projectId,
        facetId: ref.id,
        facetVersion: ref.version,
        status: "completed",
        createdAt,
        startedAt: createdAt,
        finishedAt: createdAt,
        config,
        error: null,
        topics: [...leafDefinitions, ...parentDefinitions],
        ruleId: rule.id,
      });
      const members = traceIds.flatMap((_, index) =>
        layout.applies[index] ? [index] : [],
      );
      const assignments: TopicAssignment[] = members.map((index) => {
        const k = layout.topicOf[index];
        const definition = k === undefined ? undefined : leafDefinitions[k];
        return {
          ...source(index),
          facetId: ref.id,
          facetVersion: ref.version,
          summaryProcessedAt: createdAt,
          runId,
          ruleId: rule.id,
          topicId: definition?.topicId ?? null,
          topicVersionId: definition?.topicVersionId ?? null,
          distance: definition ? 0.05 + rng.next() * 0.2 : null,
          runnerUpDistance: definition ? 0.5 + rng.next() * 0.3 : null,
          origin: "initial",
          coordinates: layout.coordinates(k, rng),
          createdAt,
        };
      });
      ctx.log(
        `publishing ${facet.facetName}: ${layout.names.length} topics in ${facet.groups.length} groups`,
      );
      for (let start = 0; start < assignments.length; start += BATCH)
        await writeTopicAssignments(assignments.slice(start, start + BATCH));
    }
    summary.links.push(`${summary.links[0]}?map=live_${rule.id}`);

    const queryParams = {
      projectId: ctx.projectId,
      prefix: `${ctx.idPrefix}-g`,
      runIds,
    };
    const verified: Record<string, number> = {
      traces: await countRows(
        "traces",
        "project_id = {projectId: String} AND startsWith(id, {prefix: String})",
        queryParams,
        "uniqExact(id)",
      ),
      maps: await prisma.topicClusteringRun.count({
        where: {
          projectId: ctx.projectId,
          id: { in: runIds },
          status: "completed",
        },
      }),
      summaries: await countRows(
        "topic_facet_summaries",
        "project_id = {projectId: String} AND startsWith(trace_id, {prefix: String}) AND summary_model = 'seed-summary'",
        queryParams,
        "uniqExact(facet_id, trace_id)",
      ),
      assignments: await countRows(
        "topic_assignments",
        "project_id = {projectId: String} AND clustering_run_id IN {runIds: Array(String)}",
        queryParams,
        "uniqExact(clustering_run_id, trace_id)",
      ),
    };
    for (const [entity, expected] of Object.entries(counts))
      if (verified[entity] !== expected)
        throw new SeedError(
          `Readback mismatch: expected ${expected} ${entity}, found ${verified[entity]}`,
        );
    return { ...summary, verified, durationMs: Date.now() - startedAt };
  },
};

function labelFacet(
  key: string,
  facetName: string,
  labels: [string, number, ((subject: string) => string)[]][],
  hiddenLabels: string[],
): SeedFacet {
  // ~200 topics across the labels, each label taking a different slice of subjects.
  const perTemplate = Math.ceil(
    200 / labels.reduce((sum, [, , templates]) => sum + templates.length, 0),
  );
  return {
    key,
    facetName,
    kind: "label",
    hiddenLabels,
    groups: labels.map(([name, share, templates], l) => ({
      name,
      share,
      topics: templates.flatMap((template, t) =>
        Array.from({ length: perTemplate }, (_, i) =>
          template(SUBJECTS[(l * 7 + t * 13 + i) % SUBJECTS.length]!),
        ),
      ),
    })),
  };
}

/**
 * Trace index → topic index, and where each topic sits on the map. Groups get
 * their share of the assigned traces; topics within a group fall off like a
 * long tail, so tiles range from dominant to a handful of traces.
 */
function layoutFacet(facet: SeedFacet, traceCount: number, rng: Rng) {
  const applicable = Math.round(traceCount * (facet.applicableShare ?? 1));
  const assigned = Math.round(applicable * (1 - OUTLIER_SHARE));
  const totalShare = facet.groups.reduce((sum, group) => sum + group.share, 0);
  const names: string[] = [];
  const groupOfTopic: number[] = [];
  const weights: number[] = [];
  for (const [g, group] of facet.groups.entries()) {
    const tail = group.topics.map((_, rank) => 1 / (rank + 2) ** 0.9);
    const tailSum = tail.reduce((sum, value) => sum + value, 0);
    for (const [rank, name] of group.topics.entries()) {
      names.push(name);
      groupOfTopic.push(g);
      weights.push((group.share / totalShare) * (tail[rank]! / tailSum));
    }
  }
  // Every topic keeps at least one trace; the rest follow the weights.
  const sizes = weights.map((weight) =>
    Math.max(1, Math.floor(weight * assigned)),
  );
  let remaining = assigned - sizes.reduce((sum, size) => sum + size, 0);
  for (let k = 0; remaining > 0; k = (k + 1) % sizes.length) {
    sizes[k]! += 1;
    remaining -= 1;
  }
  // undefined: an outlier without a topic; null: the facet does not apply.
  const order: (number | undefined | null)[] = sizes.flatMap((size, k) =>
    Array.from({ length: size }, () => k),
  );
  while (order.length < applicable) order.push(undefined);
  order.length = applicable;
  while (order.length < traceCount) order.push(null);
  // Shuffled per facet, so a trace's topics are independent across facets.
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  // Groups are islands on a wide ring; their topics ring each island's center.
  const groupCount = facet.groups.length;
  const topicsInGroup = facet.groups.map((group) => group.topics.length);
  const indexInGroup = groupOfTopic.map(
    (g, k) => groupOfTopic.slice(0, k).filter((other) => other === g).length,
  );
  return {
    names,
    groupOfTopic,
    applicable,
    applies: order.map((k) => k !== null),
    topicOf: order.map((k) => k ?? undefined),
    coordinates(k: number | undefined, random: Rng): [number, number] {
      const theta = random.next() * Math.PI * 2;
      if (k === undefined) {
        const r = random.next() * 55;
        return [Math.cos(theta) * r, Math.sin(theta) * r];
      }
      const g = groupOfTopic[k]!;
      const groupAngle = (g / groupCount) * Math.PI * 2;
      const center = [Math.cos(groupAngle) * 40, Math.sin(groupAngle) * 40];
      const topicAngle = (indexInGroup[k]! / topicsInGroup[g]!) * Math.PI * 2;
      const ring = 3 + (indexInGroup[k]! % 3) * 3;
      const spread = random.next() * 1.2;
      return [
        center[0]! + Math.cos(topicAngle) * ring + Math.cos(theta) * spread,
        center[1]! + Math.sin(topicAngle) * ring + Math.sin(theta) * spread,
      ];
    },
  };
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function unit(k: number) {
  return Array.from({ length: TOPICS_MIN_EMBEDDING_DIMENSIONS }, (_, i) =>
    i === k % TOPICS_MIN_EMBEDDING_DIMENSIONS ? 1 : 0,
  );
}

function embedding(k: number, rng: Rng) {
  const vector = unit(k).map((value) => value + rng.next() * 0.15);
  const norm = Math.hypot(...vector);
  return vector.map((value) => value / norm);
}
