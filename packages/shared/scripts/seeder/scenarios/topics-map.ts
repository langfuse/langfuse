import { prisma } from "../../../src/db";
import {
  commandClickhouse,
  createTrace,
  createObservation,
  createTracesCh,
  createObservationsCh,
  createEventsCh,
} from "../../../src/server";
import {
  createTopicFacet,
  createTopicFacetVersion,
  createTopicRun,
  getTopicRuleMapCosts,
  ensureDefaultTopicFacets,
  listTopicFacets,
  listTopicRules,
  saveTopicRule,
  writeTopicAssignments,
  writeTopicSummaries,
} from "../../../src/server/topics";
import {
  DEFAULT_TOPIC_FACETS,
  TOPICS_MIN_EMBEDDING_DIMENSIONS,
  type TopicAssignment,
  type TopicDefinition,
  type TopicFacetOutputDefinition,
  type TopicRule,
  type TopicSummary,
} from "../../../src/topics";
import { prepareTopicsCostEstimate } from "./topics-cost-estimate";
import {
  saveSeedCostRun,
  seedTopicCostSnapshots,
} from "./topics-cost-snapshots";
import type { FilterState } from "../../../src/types";
import { observationToEvent, traceToEvent } from "./event-mirror";
import { jitter, Rng, utcDayStartMs } from "./rng";
import { ScenarioDefinition, SeedError } from "./types";
import { countRows } from "./verify";

type SeedTopic = {
  name: string;
  description: string;
  count: number;
  label?: string;
};

// Sizes span two orders of magnitude so treemap tiles, grid cells and map
// clusters range from dominant to a single trace; some names are long enough
// to wrap or truncate at every width.
const INTENT_TOPICS: SeedTopic[] = [
  {
    name: "Billing and subscription questions",
    description: "Invoices, refunds, duplicate charges and plan changes.",
    count: 34,
  },
  {
    name: "Debugging API errors in production",
    description: "Stack traces, undefined properties and failing handlers.",
    count: 22,
  },
  {
    name: "Travel planning around bad weather",
    description: "Itineraries, packing lists and indoor alternatives.",
    count: 15,
  },
  {
    name: "Exporting traces and datasets to a data warehouse",
    description: "Blob storage exports, schedules and schema questions.",
    count: 11,
  },
  {
    name: "Recovering access after changing a company email address on a shared workspace",
    description: "Sign-in, account recovery and workspace ownership.",
    count: 8,
  },
  {
    name: "Prompt versioning",
    description: "Labels, rollbacks and comparing prompt versions.",
    count: 6,
  },
  {
    name: "Cost dashboards",
    description: "Token usage, model prices and spend per user.",
    count: 4,
  },
  {
    name: "Single sign-on",
    description: "SAML and OIDC configuration.",
    count: 3,
  },
  {
    name: "Data retention",
    description: "Deleting traces and retention windows.",
    count: 2,
  },
];

const ISSUE_TOPICS: SeedTopic[] = [
  {
    name: "Duplicate charges after renewal",
    description: "A renewal or retry charged the same period twice.",
    count: 20,
  },
  {
    name: "Undefined property crashes in request handlers",
    description: "Handlers dereference fields the request does not contain.",
    count: 14,
  },
  {
    name: "Login loop after SSO migration when the identity provider rotates signing certificates",
    description:
      "Users are redirected back to sign-in after a certificate change.",
    count: 9,
  },
  {
    name: "Stale forecast data",
    description: "Answers relied on an outdated weather forecast.",
    count: 6,
  },
  {
    name: "Missing invoice tax details",
    description: "Invoices without a VAT number or billing address.",
    count: 3,
  },
];

// The enterprise rule fits its own Intent map on fewer traces, so its topics
// have other names than the first rule's.
const ENTERPRISE_INTENT_TOPICS: SeedTopic[] = [
  {
    name: "Enterprise invoices and seat changes",
    description: "Annual-plan invoices, seat counts and procurement.",
    count: 34,
  },
  {
    name: "Production incidents on SSO workspaces",
    description: "Errors and outages reported by enterprise teams.",
    count: 14,
  },
];

// Labeled per-category topics for Sentiment, Outcome, and a custom Escalation risk facet.
// Each sums to 107 traces (+ 5 labeled outliers = 112 assigned cohort traces).
const SENTIMENT_TOPICS: SeedTopic[] = [
  {
    name: "Routine billing and invoice inquiries",
    description:
      "Matter-of-fact questions about billing settings and invoices.",
    count: 24,
    label: "Neutral",
  },
  {
    name: "Standard API and SDK setup questions",
    description: "Neutral technical questions referencing documentation.",
    count: 18,
    label: "Neutral",
  },
  {
    name: "Account configuration and export lookups",
    description:
      "Straightforward requests about retention and warehouse exports.",
    count: 13,
    label: "Neutral",
  },
  {
    name: "Frustrated by duplicate renewal charges",
    description: "Users upset about unexpected or repeated billing charges.",
    count: 12,
    label: "Negative",
  },
  {
    name: "Blocked by production API crashes",
    description:
      "Engineers frustrated by unhandled runtime errors in production.",
    count: 9,
    label: "Negative",
  },
  {
    name: "Angry about SSO sign-in loops",
    description: "Teams locked out after certificate rotation or SSO changes.",
    count: 6,
    label: "Negative",
  },
  {
    name: "Praising fast trace export setup",
    description:
      "Positive feedback after getting data warehouse exports running.",
    count: 9,
    label: "Positive",
  },
  {
    name: "Happy with prompt versioning workflow",
    description:
      "Users expressing satisfaction with prompt labels and rollbacks.",
    count: 6,
    label: "Positive",
  },
  {
    name: "Appreciates UI but wants retention controls",
    description:
      "Positive overall sentiment paired with missing retention features.",
    count: 6,
    label: "Mixed",
  },
  {
    name: "Likes cost dashboards but confused by pricing",
    description: "Helpful dashboards tempered by billing tier confusion.",
    count: 4,
    label: "Mixed",
  },
];

const OUTCOME_TOPICS: SeedTopic[] = [
  {
    name: "Billing question resolved cleanly",
    description: "User received exact invoice or subscription steps.",
    count: 30,
    label: "Completed",
  },
  {
    name: "API error fixed with guidance",
    description: "Handler bug diagnosed and resolved during the conversation.",
    count: 20,
    label: "Completed",
  },
  {
    name: "Export and SSO setup finished",
    description: "Configuration verified end-to-end by the user.",
    count: 14,
    label: "Completed",
  },
  {
    name: "Blocked during invoice troubleshooting",
    description: "Run stopped before duplicate renewal charge was refunded.",
    count: 13,
    label: "Not completed",
  },
  {
    name: "Waiting on IdP certificate details",
    description: "Assistant asked the user for SAML metadata to continue.",
    count: 9,
    label: "Needs input",
  },
  {
    name: "Custom retention window not supported",
    description: "Requested per-tag retention rule is unavailable in settings.",
    count: 7,
    label: "Not supported",
  },
  {
    name: "Workaround given pending product fix",
    description: "Temporary mitigation shared; underlying issue remains open.",
    count: 9,
    label: "Partial",
  },
  {
    name: "Billing update unverified by tool output",
    description: "Assistant reported change without confirmation response.",
    count: 5,
    label: "Unconfirmed",
  },
];

const ESCALATION_RISK_FACET_NAME = "Escalation risk";
const ESCALATION_RISK_OUTPUT_DEFINITION: TopicFacetOutputDefinition = {
  labels: {
    description: "Likelihood that the conversation requires human escalation.",
    categories: ["High", "Medium", "Low"],
    shouldAllowMultipleMatches: false,
    defaultHidden: ["Low"],
  },
  clusteringMode: "per_label",
  embedWithLabel: true,
};
const ESCALATION_TOPICS: SeedTopic[] = [
  {
    name: "Self-serve documentation answers",
    description:
      "Low-risk product questions answered directly by the assistant.",
    count: 38,
    label: "Low",
  },
  {
    name: "Standard workspace configuration requests",
    description: "Routine setup requests with no urgency or outage signal.",
    count: 26,
    label: "Low",
  },
  {
    name: "Repeated billing follow-ups",
    description: "Customers returning after an unresolved invoice question.",
    count: 17,
    label: "Medium",
  },
  {
    name: "Intermittent request handler timeouts",
    description:
      "Recurring latency or error spikes needing engineering triage.",
    count: 11,
    label: "Medium",
  },
  {
    name: "Production outage blocking enterprise launch",
    description: "Urgent SSO or API failures impacting live customer traffic.",
    count: 9,
    label: "High",
  },
  {
    name: "Double-charged enterprise renewal dispute",
    description: "High-value billing dispute threatening churn or chargeback.",
    count: 6,
    label: "High",
  },
];
const LABELED_OUTLIERS = 5;
const OUTLIERS = 7;
const AWAITING = 4;
const EMBEDDING_MODEL = "text-embedding-3-small";
const ISSUES_APPLICABLE = 60;
const SECOND_RULE_TRACES = 48;
// Rules are found again by name, so the prefix keeps re-runs off the project's own rules.
const RULE_NAMES = [
  "Seed: all traces",
  "Seed: enterprise workspaces on the annual plan with SSO enabled",
] as const;
const SECOND_RULE_TAGS = ["enterprise", "annual-plan", "sso"];
const SECOND_RULE_FILTER: FilterState = [
  {
    column: "tags",
    type: "arrayOptions",
    operator: "any of",
    value: SECOND_RULE_TAGS,
  },
];
const REQUEST_DETAILS = [
  "The customer asked for step-by-step instructions and a link to the relevant settings page.",
  "They tried the documented approach first and want to know why it did not work for their account.",
  "The user needs an answer today because their team is blocked on it.",
  "They shared a screenshot and asked which option applies to their plan.",
];
const OUTLIER_REQUESTS = [
  "Can you recommend a sourdough recipe for a dense rye loaf?",
  "What is a good name for a new houseplant?",
  "Translate this birthday message into Portuguese.",
  "How do I fold a fitted sheet?",
];

export const topicsMapScenario: ScenarioDefinition = {
  name: "topics-map",
  description:
    "Published Intent, Issues, Sentiment, Outcome, and custom Escalation risk maps for 116 traces, two live rules with shared processing costs, and two snapshots with fully or partially priced results. Includes per-label clusters, default-hidden categories, disjoint 2D label islands, long topic names, outliers and traces awaiting a map. Needs Topics enabled for the project. Makes no model calls.",
  supportsV4: true,
  flags: [],
  run: async (ctx, params) => {
    const startedAt = Date.now();
    const rng = new Rng(ctx.seed);
    const assignedCount =
      INTENT_TOPICS.reduce((sum, topic) => sum + topic.count, 0) + OUTLIERS;
    const traceCount = assignedCount + AWAITING;
    const dayStart = utcDayStartMs();
    const definitionCreatedAt = new Date(dayStart).toISOString();
    const cohortFrom = dayStart - 2 * 86_400_000;
    const cohortTo = dayStart - 60 * 60 * 1000;
    // Discovery traces spread across the cohort; awaiting ones arrive after it.
    const timestamps = Array.from({ length: traceCount }, (_, index) =>
      index < assignedCount
        ? cohortFrom +
          index * Math.floor((cohortTo - cohortFrom) / assignedCount) +
          jitter(ctx.seed, index, 60_000)
        : cohortTo + (index - assignedCount + 1) * 5 * 60_000,
    );
    const traceIds = timestamps.map(
      (_, index) => `${ctx.idPrefix}-m${index.toString().padStart(3, "0")}`,
    );
    const intentOf = topicIndexes(INTENT_TOPICS, OUTLIERS);
    const counts = {
      traces: traceCount,
      observations: traceCount,
      events: traceCount * 2,
      rules: RULE_NAMES.length,
      maps: 6,
      costSnapshots: 2,
      pricedLiveMaps: RULE_NAMES.length,
      summaries: traceCount * 5,
      assignments: assignedCount * 6 + ISSUES_APPLICABLE + SECOND_RULE_TRACES,
    };
    const summary = {
      scenario: "topics-map",
      target: "clickhouse" as const,
      params,
      projectId: ctx.projectId,
      environment: ctx.environment,
      traceIds,
      sessionIds: [],
      counts,
      links: [`${ctx.baseUrl}/project/${ctx.projectId}/topics`],
      dryRun: ctx.dryRun,
    };
    if (ctx.dryRun) {
      return { ...summary, verified: {}, durationMs: Date.now() - startedAt };
    }

    const requests = traceIds.map((_, index) => {
      // Traces awaiting a map ask familiar questions.
      const topic =
        INTENT_TOPICS[intentOf[index] ?? (index >= assignedCount ? 0 : -1)];
      return topic
        ? `${topic.description} Request ${index + 1}: ${rng.pick(REQUEST_DETAILS)}`
        : `Unrelated request ${index + 1}: ${rng.pick(OUTLIER_REQUESTS)}`;
    });
    const traces = traceIds.map((id, index) =>
      createTrace({
        id,
        project_id: ctx.projectId,
        environment: ctx.environment,
        timestamp: timestamps[index],
        name: "assistant-request",
        session_id: null,
        user_id: `${ctx.idPrefix}-user-${index % 9}`,
        public: false,
        bookmarked: false,
        tags: [
          "seed",
          "topics-map",
          ...(index < SECOND_RULE_TRACES ? SECOND_RULE_TAGS : []),
        ],
        metadata: { scenario: "topics-map" },
        input: JSON.stringify([{ role: "user", content: requests[index] }]),
        output: JSON.stringify([
          {
            role: "assistant",
            content: `Here is how to handle that: ${requests[index]}`,
          },
        ]),
        created_at: timestamps[index],
        updated_at: timestamps[index]! + 1800,
        event_ts: timestamps[index]! + 1800,
      }),
    );
    const generations = traces.map((trace, index) =>
      createObservation({
        id: `${trace.id}-generation`,
        project_id: ctx.projectId,
        trace_id: trace.id,
        environment: ctx.environment,
        parent_observation_id: null,
        type: "GENERATION",
        name: "answer",
        start_time: timestamps[index]! + 50,
        end_time: timestamps[index]! + 1700,
        completion_start_time: timestamps[index]! + 300,
        created_at: timestamps[index],
        updated_at: timestamps[index]! + 1800,
        event_ts: timestamps[index]! + 1800,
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
      }),
    );
    ctx.log(`writing ${traceCount} traces with v4 events`);
    await createTracesCh(traces);
    await createObservationsCh(generations);
    await createEventsCh(
      traces.flatMap((trace, index) => [
        { ...traceToEvent(trace), end_time: generations[index]!.updated_at },
        observationToEvent(generations[index]!, trace),
      ]),
    );

    let facets = await ensureDefaultTopicFacets(ctx.projectId);
    // Ensure Sentiment & Outcome built-in facets carry the latest categorical
    // outputDefinition even when seeding an existing local DB that had v1 rows.
    for (const def of DEFAULT_TOPIC_FACETS) {
      if (!def.outputDefinition) continue;
      const existing = facets.find(
        (item) => item.isBuiltIn && item.name === def.name,
      );
      const latest = existing?.versions[0];
      if (existing && latest && !latest.outputDefinition) {
        await prisma.evaluatorVersion.create({
          data: {
            evaluatorId: existing.id,
            version: latest.version + 1,
            prompt: def.prompt.trim(),
            outputDefinition: def.outputDefinition,
          },
        });
      }
    }
    facets = await listTopicFacets(ctx.projectId);
    const builtInFacet = (name: string) => {
      const found = facets.find((item) => item.isBuiltIn && item.name === name);
      if (!found?.versions[0])
        throw new SeedError(`Built-in "${name}" facet not found.`);
      return { id: found.id, version: found.versions[0].version };
    };
    let customEscalation = facets.find(
      (item) => !item.isBuiltIn && item.name === ESCALATION_RISK_FACET_NAME,
    );
    if (!customEscalation) {
      customEscalation = await createTopicFacet({
        projectId: ctx.projectId,
        name: ESCALATION_RISK_FACET_NAME,
        description:
          "How likely the trace is to need human engineering or support escalation.",
        prompt:
          "Summarize the escalation risk in one concise sentence, focusing on urgency, customer impact, and whether a human needs to step in.",
        outputDefinition: ESCALATION_RISK_OUTPUT_DEFINITION,
      });
    } else if (!customEscalation.versions[0]?.outputDefinition?.labels) {
      await createTopicFacetVersion({
        projectId: ctx.projectId,
        facetId: customEscalation.id,
        prompt:
          "Summarize the escalation risk in one concise sentence, focusing on urgency, customer impact, and whether a human needs to step in.",
        outputDefinition: ESCALATION_RISK_OUTPUT_DEFINITION,
      });
      facets = await listTopicFacets(ctx.projectId);
      customEscalation = facets.find(
        (item) => !item.isBuiltIn && item.name === ESCALATION_RISK_FACET_NAME,
      );
    }
    if (!customEscalation?.versions[0]) {
      throw new SeedError(
        `Custom "${ESCALATION_RISK_FACET_NAME}" facet not found after save.`,
      );
    }
    const geometry = {
      embeddingModel: EMBEDDING_MODEL,
      dimensions: TOPICS_MIN_EMBEDDING_DIMENSIONS,
    };
    await prepareTopicsCostEstimate(ctx.projectId, geometry);
    const intent = builtInFacet("Intent");
    const issues = builtInFacet("Issues");
    const sentiment = builtInFacet("Sentiment");
    const outcome = builtInFacet("Outcome");
    const escalation = {
      id: customEscalation.id,
      version: customEscalation.versions[0].version,
    };
    const existingRules = await listTopicRules(ctx.projectId);
    const rules: TopicRule[] = [];
    for (const [index, name] of RULE_NAMES.entries())
      rules.push(
        await saveTopicRule({
          id: existingRules.find((rule) => rule.name === name)?.id,
          projectId: ctx.projectId,
          name,
          filter: index === 0 ? [] : SECOND_RULE_FILTER,
          facetIds:
            index === 0
              ? [intent.id, issues.id, sentiment.id, outcome.id, escalation.id]
              : [intent.id],
        }),
      );

    const createdAt = new Date().toISOString();
    const source = (index: number) => ({
      traceId: traceIds[index]!,
      sessionId: null,
      projectId: ctx.projectId,
      environment: ctx.environment,
      traceName: "assistant-request",
      unitStartTime: new Date(timestamps[index]!).toISOString(),
    });
    const summaries = (
      facetRef: { id: string; version: number },
      topics: SeedTopic[],
      topicOf: (index: number) => number | undefined,
      applicable: (index: number) => boolean,
      fallbackLabels?: readonly string[],
    ): TopicSummary[] =>
      traceIds.map((_, index) => {
        const topic = topics[topicOf(index) ?? -1];
        const complete = applicable(index);
        const label =
          topic?.label ??
          (fallbackLabels && fallbackLabels.length > 0
            ? fallbackLabels[index % fallbackLabels.length]
            : undefined);
        return {
          ...source(index),
          facetId: facetRef.id,
          facetVersion: facetRef.version,
          triggerType: "rule",
          // The second rule's filter matches the first SECOND_RULE_TRACES traces.
          ruleIds: rules
            .filter(
              (rule, r) =>
                rule.facetIds.includes(facetRef.id) &&
                (r === 0 || index < SECOND_RULE_TRACES),
            )
            .map((rule) => rule.id),
          executionId: null,
          state: complete ? "complete" : "not_applicable",
          summary: complete ? summaryText(topic, requests[index]!) : "",
          labels: complete && label ? [label] : [],
          embedding: complete
            ? embedding(topicOf(index) ?? topics.length, rng)
            : [],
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
    const issuesOf = topicIndexes(ISSUE_TOPICS, OUTLIERS);
    const sentimentOf = topicIndexes(SENTIMENT_TOPICS, LABELED_OUTLIERS);
    const outcomeOf = topicIndexes(OUTCOME_TOPICS, LABELED_OUTLIERS);
    const escalationOf = topicIndexes(ESCALATION_TOPICS, LABELED_OUTLIERS);
    const intentSummaries = summaries(
      intent,
      INTENT_TOPICS,
      (index) => intentOf[index],
      () => true,
    );
    const issueSummaries = summaries(
      issues,
      ISSUE_TOPICS,
      (index) => issuesOf[index],
      (index) => index < ISSUES_APPLICABLE || index >= assignedCount,
    );
    const sentimentSummaries = summaries(
      sentiment,
      SENTIMENT_TOPICS,
      (index) => sentimentOf[index],
      () => true,
      ["Negative", "Neutral", "Positive", "Mixed"],
    );
    const outcomeSummaries = summaries(
      outcome,
      OUTCOME_TOPICS,
      (index) => outcomeOf[index],
      () => true,
      [
        "Not completed",
        "Partial",
        "Needs input",
        "Not supported",
        "Unconfirmed",
        "Completed",
      ],
    );
    const escalationSummaries = summaries(
      escalation,
      ESCALATION_TOPICS,
      (index) => escalationOf[index],
      () => true,
      ["High", "Medium", "Low"],
    );
    // Each cost snapshot owns two Intent summaries. Both live maps share the next one.
    const snapshotSummaries = intentSummaries.slice(0, 4);
    const liveSummaries = intentSummaries.slice(snapshotSummaries.length);
    liveSummaries[0]!.costDetails = { summary_input: 0.12, total: 0.12 };
    // A replay replaces these five synthetic summaries, including earlier cohort dates.
    await commandClickhouse({
      query: `DELETE FROM topic_facet_summaries
        WHERE project_id = {projectId:String} AND facet_id = {facetId:String}
          AND facet_version = {version:UInt32} AND trace_id IN {traceIds:Array(String)}
          AND transcript_version = 'seed' AND summary_model = 'seed-summary'
        SETTINGS lightweight_deletes_sync = 2`,
      params: {
        projectId: ctx.projectId,
        facetId: intent.id,
        version: intent.version,
        traceIds: traceIds.slice(0, snapshotSummaries.length + 1),
      },
    });
    // Run ids are unique across projects, so the default prefix alone would collide.
    const runPrefix = `${ctx.idPrefix}-${ctx.projectId}`;
    const maps = [
      {
        runId: `${runPrefix}-intent`,
        rule: rules[0]!,
        facet: intent,
        topics: INTENT_TOPICS,
        topicOf: (index: number) => intentOf[index],
        members: (index: number) => index < assignedCount,
        summaries: intentSummaries,
        clusteringMode: "global" as const,
      },
      {
        runId: `${runPrefix}-issues`,
        rule: rules[0]!,
        facet: issues,
        topics: ISSUE_TOPICS,
        topicOf: (index: number) => issuesOf[index],
        members: (index: number) => index < ISSUES_APPLICABLE,
        summaries: issueSummaries,
        clusteringMode: "global" as const,
      },
      {
        runId: `${runPrefix}-sentiment`,
        rule: rules[0]!,
        facet: sentiment,
        topics: SENTIMENT_TOPICS,
        topicOf: (index: number) => sentimentOf[index],
        members: (index: number) => index < assignedCount,
        summaries: sentimentSummaries,
        clusteringMode: "per_label" as const,
      },
      {
        runId: `${runPrefix}-outcome`,
        rule: rules[0]!,
        facet: outcome,
        topics: OUTCOME_TOPICS,
        topicOf: (index: number) => outcomeOf[index],
        members: (index: number) => index < assignedCount,
        summaries: outcomeSummaries,
        clusteringMode: "per_label" as const,
      },
      {
        runId: `${runPrefix}-escalation`,
        rule: rules[0]!,
        facet: escalation,
        topics: ESCALATION_TOPICS,
        topicOf: (index: number) => escalationOf[index],
        members: (index: number) => index < assignedCount,
        summaries: escalationSummaries,
        clusteringMode: "per_label" as const,
      },
      {
        runId: `${runPrefix}-enterprise-intent`,
        rule: rules[1]!,
        facet: intent,
        topics: ENTERPRISE_INTENT_TOPICS,
        topicOf: (index: number) => intentOf[index],
        members: (index: number) => index < SECOND_RULE_TRACES,
        summaries: intentSummaries,
        clusteringMode: "global" as const,
      },
    ];
    // Completed runs never change, so a re-run replaces them.
    await prisma.topicClusteringRun.deleteMany({
      where: {
        projectId: ctx.projectId,
        id: {
          in: [
            ...maps.map((map) => map.runId),
            `${runPrefix}-setup`,
            `${runPrefix}-nightly`,
          ],
        },
      },
    });
    const ruleIds = rules.map((rule) => rule.id);
    const previousMapCosts = await getTopicRuleMapCosts(ctx.projectId);
    ctx.log("writing summaries");
    await writeTopicSummaries([
      ...liveSummaries,
      ...issueSummaries,
      ...sentimentSummaries,
      ...outcomeSummaries,
      ...escalationSummaries,
    ]);
    summary.links.push(`${summary.links[0]}?map=rule:${rules[0]!.id}`);
    const snapshotRunIds: string[] = [];
    for (const map of maps) {
      const config = {
        timeRange: {
          from: new Date(cohortFrom).toISOString(),
          to: new Date(cohortTo).toISOString(),
        },
        ...geometry,
        clusteringMode: map.clusteringMode,
      };
      const definitions: TopicDefinition[] = map.topics.map((topic, k) => ({
        // The centroid geometry is immutable for a given version.
        topicVersionId: `${map.runId}-topic-${k}-${geometry.dimensions}d`,
        projectId: ctx.projectId,
        topicId: `${map.runId}-topic-${k}`,
        createdByRunId: map.runId,
        createdAt: definitionCreatedAt,
        labels: topic.label ? [topic.label] : [],
        name: topic.name,
        description: topic.description,
        centroid: unit(k),
        radius: 0.4,
        representativeSummaries: [],
        metadata: {},
      }));
      if (map === maps[0]) {
        const billing = definitions[0]!;
        billing.topicVersionId = `${billing.topicId}-priced`;
        billing.costDetails = { naming_input: 0.1, total: 0.1 };
      }
      await createTopicRun({
        id: map.runId,
        projectId: ctx.projectId,
        facetId: map.facet.id,
        facetVersion: map.facet.version,
        ruleId: map.rule.id,
        config,
      });
      const distinctLabels = Array.from(
        new Set(
          map.topics
            .map((topic) => topic.label)
            .filter((label): label is string => Boolean(label)),
        ),
      );
      const assignments: TopicAssignment[] = traceIds.flatMap((_, index) => {
        if (!map.members(index)) return [];
        const k = map.topicOf(index);
        const definition = k === undefined ? undefined : definitions[k];
        const summaryLabel = map.summaries[index]?.labels?.[0];
        return [
          {
            ...source(index),
            facetId: map.facet.id,
            facetVersion: map.facet.version,
            summaryProcessedAt: map.summaries[index]!.createdAt,
            runId: map.runId,
            ruleId: map.rule.id,
            topicId: definition?.topicId ?? null,
            topicVersionId: definition?.topicVersionId ?? null,
            distance: definition ? 0.05 + rng.next() * 0.2 : null,
            runnerUpDistance: definition ? 0.5 + rng.next() * 0.3 : null,
            origin: "initial",
            coordinates:
              map.clusteringMode === "per_label" && distinctLabels.length > 0
                ? islandCoordinates(
                    k,
                    map.topics,
                    summaryLabel ?? distinctLabels[0]!,
                    distinctLabels,
                    rng,
                  )
                : coordinates(k, map.topics.length, rng),
            createdAt,
          },
        ];
      });
      ctx.log(`publishing ${map.runId} (${assignments.length} traces)`);
      const published = await saveSeedCostRun({
        id: map.runId,
        projectId: ctx.projectId,
        facetId: map.facet.id,
        facetVersion: map.facet.version,
        status: "completed",
        createdAt,
        startedAt: createdAt,
        finishedAt: createdAt,
        config,
        error: null,
        topics: definitions,
        ruleId: map.rule.id,
      });
      await writeTopicAssignments(assignments);
      if (map === maps[0]) {
        const snapshots = await seedTopicCostSnapshots(
          ctx,
          published,
          assignments,
          snapshotSummaries,
          config.timeRange,
          geometry,
        );
        snapshotRunIds.push(...snapshots.map(({ runId }) => runId));
        summary.links.push(
          ...snapshots.map(
            ({ id }) =>
              `${summary.links[0]}?map=analysis:${id}&executionId=${id}`,
          ),
        );
      }
    }

    const queryParams = {
      projectId: ctx.projectId,
      traceIds,
      runIds: [...maps.map((map) => map.runId), ...snapshotRunIds],
    };
    const verified: Record<string, number> = {
      traces: await countRows(
        "traces",
        "project_id = {projectId: String} AND id IN {traceIds: Array(String)}",
        queryParams,
        "uniqExact(id)",
      ),
      observations: await countRows(
        "observations",
        "project_id = {projectId: String} AND trace_id IN {traceIds: Array(String)}",
        queryParams,
        "uniqExact(id)",
      ),
      events: await countRows(
        "events_full",
        "project_id = {projectId: String} AND trace_id IN {traceIds: Array(String)}",
        queryParams,
        "uniqExact(span_id)",
      ),
      rules: (await listTopicRules(ctx.projectId)).filter((rule) =>
        (RULE_NAMES as readonly string[]).includes(rule.name),
      ).length,
      maps: await prisma.topicClusteringRun.count({
        where: {
          projectId: ctx.projectId,
          id: { in: maps.map((map) => map.runId) },
          status: "completed",
        },
      }),
      summaries: await countRows(
        "topic_facet_summaries",
        "project_id = {projectId: String} AND trace_id IN {traceIds: Array(String)}",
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
    const mapCosts = await getTopicRuleMapCosts(ctx.projectId);
    verified.pricedLiveMaps = ruleIds.filter((id, index) => {
      const cost = mapCosts[id];
      const expected =
        (previousMapCosts[id] ?? 0) + (index === 0 ? 0.16 : 0.06);
      return cost != null && Math.abs(cost - expected) < 1e-12;
    }).length;
    verified.costSnapshots = snapshotRunIds.length;
    for (const [entity, expected] of Object.entries(counts)) {
      if (verified[entity] !== expected) {
        throw new SeedError(
          `Readback mismatch: expected ${expected} ${entity}, found ${verified[entity]}`,
        );
      }
    }
    return { ...summary, verified, durationMs: Date.now() - startedAt };
  },
};

/** Trace index → topic index, largest topic first; outliers map to undefined. */
function topicIndexes(topics: SeedTopic[], outliers: number) {
  const order = topics.flatMap((topic, k) =>
    Array.from({ length: topic.count }, () => k),
  );
  return [...order, ...Array.from({ length: outliers }, () => undefined)];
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

function summaryText(topic: SeedTopic | undefined, request: string) {
  if (!topic) return request;
  if (topic.label) return topic.description;
  return `${topic.name}: ${request}`;
}

/** Topics sit on a ring; outliers scatter across the whole plane. */
function coordinates(
  k: number | undefined,
  topicCount: number,
  rng: Rng,
): [number, number] {
  if (k === undefined) return [rng.next() * 20 - 10, rng.next() * 20 - 10];
  const angle = (k / topicCount) * Math.PI * 2;
  const spread = 0.6 + rng.next() * 1.4;
  const theta = rng.next() * Math.PI * 2;
  return [
    Math.cos(angle) * 6 + Math.cos(theta) * spread,
    Math.sin(angle) * 6 + Math.sin(theta) * spread,
  ];
}

/**
 * Places each category label into its own disjoint 2D island region so Scatter
 * view visually separates label partitions and toggling categories hides islands.
 */
function islandCoordinates(
  k: number | undefined,
  topics: SeedTopic[],
  label: string,
  distinctLabels: readonly string[],
  rng: Rng,
): [number, number] {
  const islandIndex = Math.max(0, distinctLabels.indexOf(label));
  const cols = Math.ceil(Math.sqrt(distinctLabels.length));
  const col = islandIndex % cols;
  const row = Math.floor(islandIndex / cols);
  const cellSpan = 22;
  const centerX = (col - (cols - 1) / 2) * cellSpan;
  const centerY =
    -(row - (Math.ceil(distinctLabels.length / cols) - 1) / 2) * cellSpan;

  if (k === undefined) {
    return [
      centerX + (rng.next() * 2 - 1) * 6.5,
      centerY + (rng.next() * 2 - 1) * 6.5,
    ];
  }
  const sameLabelIndices = topics.flatMap((topic, idx) =>
    topic.label === label ? [idx] : [],
  );
  const localIndex = Math.max(0, sameLabelIndices.indexOf(k));
  const localCount = Math.max(1, sameLabelIndices.length);
  const angle = (localIndex / localCount) * Math.PI * 2;
  const ringRadius = localCount === 1 ? 0 : 4.2;
  const spread = 0.45 + rng.next() * 1.1;
  const theta = rng.next() * Math.PI * 2;
  return [
    centerX + Math.cos(angle) * ringRadius + Math.cos(theta) * spread,
    centerY + Math.sin(angle) * ringRadius + Math.sin(theta) * spread,
  ];
}
