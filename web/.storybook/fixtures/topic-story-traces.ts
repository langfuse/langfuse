import { useState } from "react";
import {
  type Facet,
  type FacetRow,
  type TopicTraceQuery,
  type UseTopicTraces,
} from "@/src/features/topics/facet-topics";
import {
  prepareTopicDisplay,
  UNASSIGNED_TOPIC_ID,
} from "@/src/features/topics/prepare-topic-display";
import {
  prepareTopicGroups,
  useTopicGroupView,
} from "@/src/features/topics/topic-groups";

type StoryRow = Omit<FacetRow, "outcome"> & { outcome: string };

type StoryTopic = Omit<Facet["topics"][number], "groupId"> & {
  groupId?: string | null;
};

/** Stories' facet with counts derived from their rows, like the server's aggregates; ungrouped unless given groups. */
export function storyFacet(
  facet: Omit<
    Facet,
    "counts" | "window" | "usableCount" | "awaitingCount" | "groups" | "topics"
  > & { groups?: Facet["groups"]; topics: StoryTopic[] },
  rows: readonly StoryRow[],
): Facet {
  const count = (outcome: string) =>
    rows.filter((row) => row.outcome === outcome).length;
  return {
    ...facet,
    groups: facet.groups ?? [],
    topics: facet.topics.map((topic) => ({
      ...topic,
      groupId: topic.groupId ?? null,
    })),
    window: { from: new Date("2026-10-01"), to: new Date("2026-10-08") },
    usableCount: rows.length,
    awaitingCount: count("awaiting_map"),
    counts: {
      total: rows.length,
      assigned: count("assigned"),
      outlier: count("outlier"),
      awaitingMap: count("awaiting_map"),
      notApplicable: count("not_applicable"),
      insufficientInput: count("insufficient_input"),
      emptyInput: count("empty_input"),
      inputTooLarge: count("input_too_large"),
    },
  };
}

function matches(row: StoryRow, query: TopicTraceQuery) {
  if (query.traceId && row.traceId !== query.traceId) return false;
  if (query.assigned !== undefined && (row.topicId !== null) !== query.assigned)
    return false;
  if (query.topicIds) {
    const listed = query.topicIds.values.includes(row.topicId ?? "");
    if ((query.topicIds.operator === "any of") !== listed) return false;
  }
  if (query.statuses) {
    const listed = (query.statuses.values as string[]).includes(row.outcome);
    if ((query.statuses.operator === "any of") !== listed) return false;
  }
  return true;
}

/** Filters story rows the way the server does; `pageSize` pages them so lists start short. */
export function staticTopicTraces(
  rows: readonly StoryRow[],
  pageSize = Infinity,
): UseTopicTraces {
  return function useStaticTopicTraces(query) {
    const [loaded, setLoaded] = useState(pageSize);
    const matching = query ? rows.filter((row) => matches(row, query)) : [];
    return {
      rows: matching.slice(0, loaded) as FacetRow[],
      isLoading: false,
      isLoadingMore: false,
      error: null,
      hasMore: matching.length > loaded,
      loadMore: () => setLoaded((count) => count + pageSize),
    };
  };
}

type StoryGroupSpec = {
  id: string;
  name: string;
  kind: "label" | "parent";
  collapsedByDefault?: boolean;
  /** Where the group's cluster sits on the story map. */
  center: [number, number];
  topics: { name: string; count: number }[];
};

/** Deterministic jitter, so map stories render the same every time. */
function jitter(seed: number) {
  const value = Math.sin(seed * 12.9898) * 43758.5453;
  return value - Math.floor(value) - 0.5;
}

/** A grouped facet with its trace rows and a map whose groups sit in their own regions. */
function groupedStoryFacet({
  facetId,
  name,
  groups,
  unassignedCount = 0,
}: {
  facetId: string;
  name: string;
  groups: StoryGroupSpec[];
  unassignedCount?: number;
}) {
  const topics = groups.flatMap((group) =>
    group.topics.map((topic, index) => ({
      id: `${group.id}-topic-${index}`,
      versionId: `${group.id}-topic-${index}-v1`,
      runId: "run",
      groupId: group.id,
      name: topic.name,
      description: `Traces about “${topic.name}”: what the user asked for, what the assistant tried, and where the run ended.`,
      count: topic.count,
    })),
  );
  const groupKindById = new Map(groups.map((group) => [group.id, group]));
  const rows: StoryRow[] = [
    ...topics.flatMap((topic) => {
      const group = groupKindById.get(topic.groupId);
      const labels = group?.kind === "label" ? [group.name] : undefined;
      return Array.from({ length: topic.count }, (_, index) => ({
        traceId: `${topic.id}-trace-${index}`,
        summary: `${topic.name} ${index + 1}`,
        ...(labels ? { labels } : {}),
        topicId: topic.id,
        topicName: topic.name,
        outcome: "assigned" as const,
        facetVersion: 1,
        unitStartTime: new Date(
          Date.parse("2026-10-08") - index * 7 * 60_000,
        ).toISOString(),
      }));
    }),
    ...Array.from({ length: unassignedCount }, (_, index) => ({
      traceId: `unassigned-trace-${index}`,
      summary: `Request ${index + 1} that fit no topic`,
      topicId: null,
      topicName: null,
      outcome: "outlier" as const,
      facetVersion: 1,
      unitStartTime: new Date(
        Date.parse("2026-10-08") - index * 11 * 60_000,
      ).toISOString(),
    })),
  ];
  const facet = storyFacet(
    {
      facetId,
      name,
      facetVersion: 1,
      groups: groups.map((group) => ({
        id: group.id,
        name: group.name,
        description: "",
        kind: group.kind,
        collapsedByDefault: group.collapsedByDefault ?? false,
      })),
      topics,
      map: {
        runId: `${facetId}-run`,
        topics: topics.map(({ id, versionId, runId, name, description }) => ({
          id,
          versionId,
          runId,
          name,
          description,
        })),
      },
    },
    rows,
  );
  let seed = 0;
  const points = rows.map((row) => {
    seed += 1;
    const groupIndex = groups.findIndex((group) =>
      row.topicId?.startsWith(`${group.id}-topic-`),
    );
    if (groupIndex < 0)
      return {
        ...row,
        x: jitter(seed) * 120,
        y: jitter(seed + 0.5) * 80,
      };
    const group = groups[groupIndex];
    const topicIndex = Number(row.topicId?.split("-topic-")[1] ?? 0);
    const angle = (topicIndex / group.topics.length) * Math.PI * 2;
    return {
      ...row,
      x: group.center[0] + Math.cos(angle) * 9 + jitter(seed) * 6,
      y: group.center[1] + Math.sin(angle) * 9 + jitter(seed + 0.5) * 6,
    };
  });
  const mapPointOutcome = (
    outcome: string,
  ): "assigned" | "outlier" | "unassigned" => {
    if (outcome === "assigned" || outcome === "outlier") return outcome;
    return "unassigned";
  };
  const map = {
    status: "ready" as const,
    reason: null,
    missingSummaryCount: 0,
    unpositionedCount: 0,
    points: points.map(
      ({
        traceId,
        summary,
        labels,
        unitStartTime,
        topicId,
        outcome,
        x,
        y,
      }) => ({
        traceId,
        summary,
        ...(labels && labels.length > 0 ? { labels } : {}),
        unitStartTime,
        topicId,
        outcome: mapPointOutcome(outcome),
        x,
        y,
      }),
    ),
  };
  return { facet, rows, map };
}

/** Sentiment with user-defined labels; Neutral is collapsed by default. */
export const sentimentGroupsStory = groupedStoryFacet({
  facetId: "sentiment",
  name: "Sentiment",
  unassignedCount: 24,
  groups: [
    {
      id: "negative",
      name: "Negative",
      kind: "label",
      center: [40, -10],
      topics: [
        { name: "Frustration with repeated failed edits", count: 74 },
        { name: "Pushback on incorrect answers", count: 58 },
        { name: "Complaints about slow responses", count: 52 },
        { name: "Dissatisfaction with ignored instructions", count: 46 },
        { name: "Annoyance at lost work", count: 38 },
        { name: "Irritation with repeated clarifying questions", count: 29 },
        { name: "Distrust after hallucinated references", count: 25 },
        { name: "Confusion over billing and limits", count: 22 },
        { name: "Anger about broken exports", count: 17 },
      ],
    },
    {
      id: "positive",
      name: "Positive",
      kind: "label",
      center: [-40, 20],
      topics: [
        { name: "Thanks after a successful fix", count: 41 },
        { name: "Praise for speed", count: 28 },
        { name: "Delight with generated designs", count: 24 },
        { name: "Relief after resolving a long-running issue", count: 19 },
      ],
    },
    {
      id: "neutral",
      name: "Neutral",
      kind: "label",
      collapsedByDefault: true,
      center: [0, 45],
      topics: [
        { name: "Plain follow-up questions", count: 160 },
        { name: "Routine status checks", count: 120 },
        { name: "Formatting requests", count: 90 },
      ],
    },
  ],
});

/** Outcome with generated parent topics over its leaf topics. */
export const outcomeGroupsStory = groupedStoryFacet({
  facetId: "outcome",
  name: "Outcome",
  unassignedCount: 30,
  groups: (
    [
      [
        "interrupted",
        "Interrupted before a response",
        [-60, -30],
        [
          ["User stopped the generation", 48],
          ["Session closed mid-stream", 31],
          ["Client timeout during streaming", 22],
          ["Request cancelled after retry", 14],
        ],
      ],
      [
        "no-output",
        "Generation ended without output",
        [0, -45],
        [
          ["Empty completion returned", 40],
          ["Output dropped by the post-processor", 26],
          ["Stop sequence hit immediately", 19],
        ],
      ],
      [
        "blocked",
        "Blocked by policy or prompt rejection",
        [60, -30],
        [
          ["Content filter on user input", 36],
          ["Refusal on account actions", 25],
          ["Prompt injection blocked", 17],
          ["Unsupported language rejected", 9],
        ],
      ],
      [
        "import",
        "Import and file read failures",
        [-65, 20],
        [
          ["CSV upload could not be parsed", 30],
          ["PDF text extraction failed", 21],
          ["File larger than the upload limit", 12],
        ],
      ],
      [
        "edits",
        "Edits rejected or not applied",
        [65, 20],
        [
          ["Patch did not match the file", 24],
          ["User rejected the proposed change", 18],
          ["Edit lost on save", 10],
        ],
      ],
      [
        "tool",
        "No deliverable after tool failure",
        [0, 0],
        [
          ["Search tool returned an error", 38],
          ["Calendar API rate limited", 22],
          ["Database query timed out", 15],
          ["Webhook delivery failed", 8],
        ],
      ],
      [
        "rendering",
        "Rendering and preview failures",
        [-25, 50],
        [
          ["Chart preview failed to render", 20],
          ["Markdown table broke the layout", 14],
        ],
      ],
      [
        "quota",
        "Plan and quota restrictions",
        [30, 50],
        [
          ["Monthly token quota reached", 16],
          ["Feature not in the current plan", 11],
        ],
      ],
      // No topics in the window: the map must not draw it.
      ["quiet", "Billing disputes", [-30, -60], []],
    ] as const
  ).map(([id, groupName, center, topics]) => ({
    id,
    name: groupName,
    kind: "parent" as const,
    center: [...center] as [number, number],
    topics: topics.map(([topicName, count]) => ({ name: topicName, count })),
  })),
});

/**
 * Categorized facet with short, medium, and very long labels plus non-complete
 * status rows leading the trace list for badge truncation, wrapping, and tooltip review.
 */
export const statusAndLabelBadgesStory = (() => {
  const shortLabel = "OK";
  const mediumLabel = "Billing escalation";
  const longLabel =
    "Escalated enterprise compliance & multi-region webhook retry failure";
  const reviewLabel = "Needs human supervisor review";
  const base = groupedStoryFacet({
    facetId: "triage-status",
    name: "Triage outcome",
    unassignedCount: 6,
    groups: [
      {
        id: "escalated-long",
        name: longLabel,
        kind: "label",
        center: [42, -16],
        topics: [
          { name: "Webhook TLS handshake retries", count: 24 },
          { name: "Cross-region audit export delays", count: 16 },
        ],
      },
      {
        id: "billing-medium",
        name: mediumLabel,
        kind: "label",
        center: [-40, -14],
        topics: [
          { name: "Invoice line-item discrepancy", count: 22 },
          { name: "Duplicate seat renewal charge", count: 14 },
        ],
      },
      {
        id: "ok-short",
        name: shortLabel,
        kind: "label",
        center: [-32, 34],
        topics: [
          { name: "API key rotation walkthrough", count: 28 },
          { name: "SDK setup confirmation", count: 19 },
        ],
      },
      {
        id: "supervisor-review",
        name: reviewLabel,
        kind: "label",
        center: [34, 34],
        topics: [{ name: "Custom retention policy exception", count: 12 }],
      },
    ],
  });
  const baseTime = Date.parse("2026-10-08T12:00:00.000Z");
  const leadRows: StoryRow[] = [
    {
      traceId: "trace-long-label",
      summary: `${longLabel}: Customer reported repeated EU-to-US webhook retries failing compliance SLA checks across three workspaces.`,
      labels: [longLabel],
      topicId: "escalated-long-topic-0",
      topicName: "Webhook TLS handshake retries",
      outcome: "assigned",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 1 * 60_000).toISOString(),
    },
    {
      traceId: "trace-short-label",
      summary: `${shortLabel}: Verified new project API key and confirmed traces appear in the dashboard.`,
      labels: [shortLabel],
      topicId: "ok-short-topic-0",
      topicName: "API key rotation walkthrough",
      outcome: "assigned",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 2 * 60_000).toISOString(),
    },
    {
      traceId: "trace-medium-label",
      summary: `${mediumLabel}: Requested credit memo for duplicate enterprise seats billed after workspace merge.`,
      labels: [mediumLabel],
      topicId: "billing-medium-topic-0",
      topicName: "Invoice line-item discrepancy",
      outcome: "assigned",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 3 * 60_000).toISOString(),
    },
    {
      traceId: "trace-review-label",
      summary:
        "Enterprise admin asked for a 90-day custom PII retention exception before migrating production traffic.",
      labels: [reviewLabel],
      topicId: "supervisor-review-topic-0",
      topicName: "Custom retention policy exception",
      outcome: "assigned",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 4 * 60_000).toISOString(),
    },
    {
      traceId: "trace-not-applicable",
      summary:
        "Scheduled health-check ping succeeded with no user conversation.",
      topicId: null,
      topicName: null,
      outcome: "not_applicable",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 5 * 60_000).toISOString(),
    },
    {
      traceId: "trace-insufficient-input",
      summary: "No applicable summary.",
      topicId: null,
      topicName: null,
      outcome: "insufficient_input",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 6 * 60_000).toISOString(),
    },
    {
      traceId: "trace-input-too-large",
      summary: "",
      topicId: null,
      topicName: null,
      outcome: "input_too_large",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 7 * 60_000).toISOString(),
    },
    {
      traceId: "trace-empty-input",
      summary: "Empty input",
      topicId: null,
      topicName: null,
      outcome: "empty_input",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 8 * 60_000).toISOString(),
    },
    {
      traceId: "trace-invalid-output",
      summary: "",
      topicId: null,
      topicName: null,
      outcome: "invalid_output",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 9 * 60_000).toISOString(),
    },
    {
      traceId: "trace-failed",
      summary: "",
      topicId: null,
      topicName: null,
      outcome: "failed",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 10 * 60_000).toISOString(),
    },
    {
      traceId: "trace-awaiting-map",
      summary:
        "Fresh trace summarized minutes ago; awaiting the next scheduled topic map run without a status badge.",
      topicId: null,
      topicName: null,
      outcome: "awaiting_map",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 11 * 60_000).toISOString(),
    },
    {
      traceId: "trace-outlier-labeled",
      summary:
        "One-off procurement questionnaire about SOC 2 Type II invoice formatting.",
      labels: [mediumLabel],
      topicId: null,
      topicName: null,
      outcome: "outlier",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 12 * 60_000).toISOString(),
    },
    {
      traceId: "trace-complete-unlabeled",
      summary:
        "Ordinary completed trace without a categorical label remains badge-free.",
      topicId: "ok-short-topic-1",
      topicName: "SDK setup confirmation",
      outcome: "assigned",
      facetVersion: 1,
      unitStartTime: new Date(baseTime - 13 * 60_000).toISOString(),
    },
  ];
  const rows = [...leadRows, ...base.rows];
  const facet = storyFacet(
    {
      facetId: base.facet.facetId,
      name: base.facet.name,
      facetVersion: base.facet.facetVersion,
      groups: base.facet.groups,
      topics: base.facet.topics,
      map: base.facet.map,
    },
    rows,
  );
  return { facet, rows, map: base.map };
})();

/** Clears the per-user group view, so each story starts from the facet's defaults. */
export function resetTopicGroupView() {
  for (const key of Object.keys(sessionStorage))
    if (key.startsWith("topics-groups:")) sessionStorage.removeItem(key);
  localStorage.removeItem("topicsTreemapGroupLayout");
}

/** The grouped facet's display groups and the real per-user view over them. */
export function useStoryGroupView(facet: Facet) {
  const flatTopics = prepareTopicDisplay(facet, "treemap").topics;
  const groups = prepareTopicGroups(facet, flatTopics);
  const unassigned = flatTopics.find(
    (topic) => topic.id === UNASSIGNED_TOPIC_ID,
  );
  const controls = useTopicGroupView({
    projectId: "storybook-topics",
    viewKey: facet.facetId,
    groups,
  });
  return { groups, unassigned, controls };
}
