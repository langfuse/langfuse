/* eslint-disable @repo/no-length-as-boolean */
import { type FilterState, LangfuseNotFoundError } from "@langfuse/shared";
import { type TopicGroup } from "../topic-groups";
import {
  orderByFacetIds,
  sortTopicFacets,
  TOPICS_MAX_TIME_RANGE_MS,
  topicLabelColor,
  topicTimeRangeSchema,
  type CrossFacetTopicFilter,
  type TopicAssignment,
  type TopicDefinition,
  type TopicFacet,
  type TopicFacetOutputConfig,
  type TopicRun,
  type TopicSummary,
  type TopicTimeRange,
} from "@langfuse/shared/topics";
import {
  getTopicResultCounts,
  listCurrentTopicSummaries,
  OBSERVATIONS_TO_TRACE_INTERVAL_DAYS,
  type TopicAssignmentStatus,
  type TopicResultCondition,
  type TopicResultCursor,
  type TopicSummaryState,
} from "@langfuse/shared/src/server";
import {
  currentTopicTraceIdsCondition,
  getCurrentTopicMapRows,
  getLatestFacetSummaries,
  getPublishedTopicRun,
  getTopicRuleMap,
  getTopicRun,
  getTopicRuns,
  getTopicTraceUnitTimeRange,
  hasStoredTopicSummaries,
  listTopicFacets,
  listTopicRules,
  readLatestTopicAssignments,
  topicMatchingTraceIdsQuery,
  TRACE_SPAN_MARGIN_MS,
  TRACE_START_SLACK_MS,
} from "@langfuse/shared/topics/server";
import { prisma } from "@langfuse/shared/src/db";
import { requireAnalysis } from "./slices";

function resolveTopicResult(
  summary: Pick<
    TopicSummary,
    | "projectId"
    | "facetId"
    | "facetVersion"
    | "traceId"
    | "unitStartTime"
    | "createdAt"
    | "state"
  >,
  stored?: TopicAssignment,
) {
  const assignment =
    summary.state === "complete" &&
    stored?.projectId === summary.projectId &&
    stored.facetId === summary.facetId &&
    stored.facetVersion === summary.facetVersion &&
    stored.traceId === summary.traceId &&
    stored.unitStartTime === summary.unitStartTime &&
    stored.summaryProcessedAt === summary.createdAt
      ? stored
      : undefined;
  let outcome: string = summary.state;
  if (summary.state === "complete") outcome = "awaiting_map";
  if (assignment) outcome = assignment.topicId ? "assigned" : "outlier";
  return { assignment, outcome };
}

const DEFAULT_RESULT_WINDOW_MS = 7 * 86_400_000;

/**
 * The Topics page window of a facet: from its published map's clustering
 * cohort to now, so the page follows the latest map instead of a time filter.
 * Without a map, the last 7 days.
 */
function facetResultWindow(
  run: TopicRun | null,
  to = new Date(),
): TopicTimeRange {
  const cohort = topicTimeRangeSchema.safeParse(run?.config.timeRange);
  const from = cohort.success
    ? Math.max(
        cohort.data.from.getTime(),
        to.getTime() - TOPICS_MAX_TIME_RANGE_MS,
      )
    : to.getTime() - DEFAULT_RESULT_WINDOW_MS;
  return { from: new Date(from), to };
}

type TopicMapScope = { ruleId?: string; analysisId?: string };

/**
 * The map each facet shows and the window it counts. A rule's map, when the
 * project has several rules, and an analysis snapshot list only the traces
 * their run assigned, since summaries are shared across rules.
 */
type FacetMap = {
  facet: TopicFacet;
  run: TopicRun | null;
  window: TopicTimeRange;
  membersOnly: boolean;
  /** Analysis facets only: how the run ended. */
  outcome?: string | null;
};

export async function resolveFacetMaps(
  projectId: string,
  scope: TopicMapScope,
  facets: TopicFacet[],
  timeRange?: TopicTimeRange,
): Promise<FacetMap[]> {
  if (scope.analysisId) {
    const execution = await requireAnalysis(projectId, scope.analysisId);
    return Promise.all(
      orderByFacetIds(execution.facets, facets).flatMap((progress) => {
        const facet = facets.find((item) => item.id === progress.facetId);
        if (!facet) return [];
        return [
          (async () => {
            const run = progress.runId
              ? await getTopicRun(projectId, progress.runId)
              : null;
            return {
              facet,
              run: run?.status === "completed" ? run : null,
              window: execution.input.timeRange,
              membersOnly: true,
              outcome: progress.outcome,
            };
          })(),
        ];
      }),
    );
  }
  // Only facets enabled on a rule get tabs; without rules, all show.
  const rules = await listTopicRules(projectId);
  const scoped = scope.ruleId
    ? rules.filter((rule) => rule.id === scope.ruleId)
    : rules;
  if (scope.ruleId && !scoped.length)
    throw new LangfuseNotFoundError("Topic rule not found in this project.");
  const enabledFacetIds = scoped.length
    ? new Set(scoped.flatMap((rule) => rule.facetIds))
    : null;
  const enabled = facets.filter(
    (facet) => !enabledFacetIds || enabledFacetIds.has(facet.id),
  );
  const now = new Date();
  return Promise.all(
    enabled.map(async (facet) => {
      const run = scope.ruleId
        ? await getTopicRuleMap(projectId, scope.ruleId, facet.id)
        : await getPublishedTopicRun(projectId, facet.id);
      return {
        facet,
        run,
        window: timeRange ?? facetResultWindow(run, now),
        membersOnly: Boolean(scope.ruleId) && rules.length > 1,
      };
    }),
  );
}

/** Topic and status counts per facet map, aggregated in ClickHouse. */
export async function facetMapCounts(
  projectId: string,
  maps: FacetMap[],
  options?: {
    /** Topic counts only: the summary counts read as 0. */
    skipSummaryCounts?: boolean;
  },
) {
  // Facets whose maps share a cohort window share one count query.
  const groups = new Map<string, FacetMap[]>();
  for (const map of maps) {
    const key = `${map.window.from.getTime()}:${map.window.to.getTime()}`;
    groups.set(key, [...(groups.get(key) ?? []), map]);
  }
  const countsByFacet = new Map(
    (
      await Promise.all(
        [...groups.values()].map((group) =>
          getTopicResultCounts({
            projectId,
            window: group[0].window,
            facets: group.map(({ facet, run }) => ({
              facetId: facet.id,
              version: facet.versions[0]?.version ?? null,
              runId: run?.id ?? null,
              skipSummaryCounts: options?.skipSummaryCounts,
            })),
          }),
        ),
      )
    )
      .flat()
      .map((count) => [count.facetId, count]),
  );
  return maps.map(({ facet, run, window, membersOnly, outcome }) => {
    const count = countsByFacet.get(facet.id)!;
    const grouping = topicGrouping(
      run?.topics ?? [],
      new Map(count.topics.map((topic) => [topic.topicId, topic.count])),
      facet.outputConfig.display,
    );
    // Parents group topics and never get a tile, even if a trace was assigned to one.
    const current = new Map(
      grouping.leaves.map((topic) => [topic.topicId, topic]),
    );
    const topics = count.topics.flatMap((topic) => {
      const definition = current.get(topic.topicId);
      return definition
        ? [
            {
              id: topic.topicId,
              versionId: definition.topicVersionId,
              runId: definition.createdByRunId,
              name: definition.name,
              description: definition.description,
              count: topic.count,
              groupId: grouping.groupOf(definition),
            },
          ]
        : [];
    });
    const members = count.assigned + count.outliers;
    return {
      facetId: facet.id,
      name: facet.name,
      facetVersion: facet.versions[0]?.version ?? null,
      window,
      usableCount: membersOnly ? members : count.usable,
      awaitingCount: membersOnly ? 0 : count.awaiting,
      counts: membersOnly
        ? {
            total: members,
            assigned: count.assigned,
            outlier: count.outliers,
            awaitingMap: 0,
            notApplicable: 0,
            insufficientInput: 0,
            emptyInput: 0,
            inputTooLarge: 0,
          }
        : {
            total: count.total,
            assigned: count.assigned,
            outlier: count.outliers,
            awaitingMap: count.awaiting,
            notApplicable: count.notApplicable,
            insufficientInput: count.insufficientInput,
            emptyInput: count.emptyInput,
            inputTooLarge: count.inputTooLarge,
          },
      topics,
      groups: grouping.groups,
      // Picked label colors, also for labels that have no group on this map.
      labelColors: facet.outputConfig.display.labelColors ?? {},
      map: run
        ? {
            runId: run.id,
            topics: grouping.leaves.map((topic) => ({
              id: topic.topicId,
              versionId: topic.topicVersionId,
              runId: topic.createdByRunId,
              name: topic.name,
              description: topic.description,
            })),
          }
        : null,
      ...(outcome !== undefined ? { outcome } : {}),
    };
  });
}

/**
 * Groups a map's leaf topics one level deep: under generated parent topics,
 * else under each leaf's category label. Parents are never assigned traces,
 * so they stay off the map.
 */
function topicGrouping(
  definitions: TopicDefinition[],
  counts: Map<string, number>,
  display: TopicFacetOutputConfig["display"],
) {
  const leaves = definitions.filter((topic) => topic.type !== "parent");
  const parents = definitions.filter((topic) => topic.type === "parent");
  if (parents.length > 0) {
    const parentIds = new Set(parents.map((topic) => topic.topicId));
    return {
      leaves,
      groups: parents.map((topic): TopicGroup => ({
        id: topic.topicId,
        name: topic.name,
        description: topic.description,
        kind: "parent",
        collapsedByDefault: false,
      })),
      groupOf: (topic: TopicDefinition) =>
        topic.parentTopicId && parentIds.has(topic.parentTopicId)
          ? topic.parentTopicId
          : null,
    };
  }
  // Until categories come from the facet definition, labels order by size, hidden last.
  const labelSizes = new Map<string, number>();
  for (const topic of leaves) {
    const label = topic.labels[0];
    if (label)
      labelSizes.set(
        label,
        (labelSizes.get(label) ?? 0) + (counts.get(topic.topicId) ?? 0),
      );
  }
  const hidden = new Set(display.hiddenLabels);
  const labels = [...labelSizes.keys()].toSorted(
    (a, b) =>
      Number(hidden.has(a)) - Number(hidden.has(b)) ||
      labelSizes.get(b)! - labelSizes.get(a)!,
  );
  return {
    leaves,
    groups: labels.map((label): TopicGroup => ({
      id: `label:${label}`,
      name: label,
      description: "",
      kind: "label",
      collapsedByDefault: hidden.has(label),
      labelColor: topicLabelColor(display, label),
    })),
    groupOf: (topic: TopicDefinition) =>
      topic.labels[0] ? `label:${topic.labels[0]}` : null,
  };
}

/**
 * Topic and status counts per enabled facet. Without an explicit window, each
 * facet uses its published map's window. With a rule, facets and maps narrow
 * to that rule. Traces themselves are paged by `listTopicTraces`.
 */
export async function currentTopicResults(
  projectId: string,
  timeRange?: TopicTimeRange,
  { facetIds, ruleId }: { facetIds?: string[]; ruleId?: string } = {},
) {
  const facets = sortTopicFacets(await listTopicFacets(projectId)).filter(
    (facet) => !facetIds || facetIds.includes(facet.id),
  );
  if (!facets.length) return { hasStoredSummaries: false, facets: [] };
  const hasStoredSummaries = await hasStoredTopicSummaries(projectId);
  if (!hasStoredSummaries) return { hasStoredSummaries, facets: [] };
  const maps = await resolveFacetMaps(projectId, { ruleId }, facets, timeRange);
  return { hasStoredSummaries, facets: await facetMapCounts(projectId, maps) };
}

/** One analysis run's maps: its own snapshot over its fixed window, never current topics. */
export async function analysisTopicResults(
  projectId: string,
  executionId: string,
) {
  const execution = await requireAnalysis(projectId, executionId);
  const facets = sortTopicFacets(await listTopicFacets(projectId));
  const maps = await resolveFacetMaps(
    projectId,
    { analysisId: executionId },
    facets,
  );
  return {
    execution: {
      id: execution.id,
      status: execution.status,
      phase: execution.phase,
      createdAt: execution.createdAt,
      timeRange: execution.input.timeRange,
      ...execution.input.analysis,
      // Per-facet progress while the snapshot summarizes and groups.
      progress: orderByFacetIds(execution.facets, facets).map((facet) => ({
        facetId: facet.facetId,
        outcome: facet.outcome,
        requested: facet.counts.requested,
        complete: facet.counts.complete,
      })),
    },
    facets: await facetMapCounts(projectId, maps),
  };
}

/** Current result per trace, facet and rule map for a few traces, resolved independently of execution batches. */
async function currentTopicRows(
  projectId: string,
  timeRange: TopicTimeRange,
  traceIds: string[],
) {
  const facets = sortTopicFacets(await listTopicFacets(projectId));
  const hasStoredSummaries =
    facets.length > 0 && (await hasStoredTopicSummaries(projectId));
  if (!hasStoredSummaries) return { hasStoredSummaries, facets: [] };
  // Only facets enabled on a rule get tabs; without rules, all show.
  const rules = await listTopicRules(projectId);
  const enabledFacetIds = rules.length
    ? new Set(rules.flatMap((rule) => rule.facetIds))
    : null;
  const ruleNames = new Map(rules.map((rule) => [rule.id, rule.name]));
  const shown = facets.filter(
    (facet) => !enabledFacetIds || enabledFacetIds.has(facet.id),
  );
  const allMaps = await getCurrentTopicMapRows(
    projectId,
    shown.map((facet) => facet.id),
  );
  const currentFacets = await Promise.all(
    shown.map(async (facet) => {
      const maps = allMaps.filter(({ run }) => run.facetId === facet.id);
      const [runs, storedAssignments, storedSummaries] = await Promise.all([
        getTopicRuns(
          projectId,
          maps.map(({ run }) => run.id),
        ),
        readLatestTopicAssignments(
          projectId,
          facet.id,
          maps.map(({ run }) => run.id),
          timeRange,
          traceIds,
        ),
        getLatestFacetSummaries(
          projectId,
          facet.id,
          undefined,
          timeRange,
          traceIds,
        ),
      ]);
      const summaries = storedSummaries.filter((row) => row.traceId !== null);
      // Rules sharing the facet each keep a map; a trace has a result in each.
      return (maps.length ? maps : [null]).map((map) => {
        const run = runs.find((item) => item.id === map?.run.id);
        const assignmentByTrace = new Map(
          storedAssignments
            .filter((row) => row.runId === map?.run.id)
            .map((row) => [row.traceId, row]),
        );
        const topicByVersion = new Map(
          run?.topics.map((topic) => [topic.topicVersionId, topic]),
        );
        return {
          facetId: facet.id,
          name: facet.name,
          display: facet.outputConfig.display,
          runId: map?.run.id ?? null,
          ruleName: map?.ruleId ? (ruleNames.get(map.ruleId) ?? null) : null,
          rows: summaries.map((summary) => {
            const { assignment, outcome } = resolveTopicResult(
              summary,
              assignmentByTrace.get(summary.traceId),
            );
            return {
              traceId: summary.traceId,
              summary: summary.summary,
              // A labelled facet's answer; per-label topic names leave it out.
              label: summary.labels[0] ?? null,
              outcome,
              topicId: assignment?.topicId ?? null,
              topicName: assignment?.topicVersionId
                ? (topicByVersion.get(assignment.topicVersionId)?.name ?? null)
                : null,
            };
          }),
          mapTopicIds: run?.topics.map((topic) => topic.topicId) ?? [],
        };
      });
    }),
  ).then((entries) => entries.flat());
  return { hasStoredSummaries, facets: currentFacets };
}

/** Current result per facet for one trace; summaries start within a few days of the trace. */
export async function traceFacetResults(
  projectId: string,
  traceId: string,
  timestamp: Date,
) {
  const slackMs = OBSERVATIONS_TO_TRACE_INTERVAL_DAYS * 86_400_000;
  // Narrow to the trace's exact source time so assignment reads prune to its minute.
  const unitTimeRange = await getTopicTraceUnitTimeRange(projectId, [traceId], {
    from: new Date(timestamp.getTime() - slackMs),
    to: new Date(timestamp.getTime() + slackMs),
  });
  if (!unitTimeRange) return [];
  const { facets } = await currentTopicRows(projectId, unitTimeRange, [
    traceId,
  ]);
  return facets.map((facet) => {
    const row = facet.rows.find((item) => item.traceId === traceId);
    return {
      facetId: facet.facetId,
      name: facet.name,
      runId: facet.runId,
      // Set when several rules map the facet, so each result says whose map it is.
      ruleName:
        facets.filter((item) => item.facetId === facet.facetId).length > 1
          ? facet.ruleName
          : null,
      summary: row?.summary ?? null,
      label: row?.label ?? null,
      labelColor:
        (row?.label && topicLabelColor(facet.display, row.label)) || null,
      outcome: row?.outcome ?? null,
      topicId: row?.topicId ?? null,
      topicName: row?.topicName ?? null,
      // Slot in the published map; picks the topic's color.
      topicIndex: facet.mapTopicIds.indexOf(row?.topicId ?? ""),
    };
  });
}

/**
 * Resolves cross-facet topic filters within the same rule/snapshot into ClickHouse
 * `trace_id [NOT] IN (…)` predicates. Returns `null` when a positive filter targets a
 * facet without a completed map in this scope (no trace can match).
 */
export async function resolveCrossFacetTraceConditions(
  projectId: string,
  scope: TopicMapScope,
  viewedWindow: TopicTimeRange,
  otherFacetTopics: CrossFacetTopicFilter[] | undefined,
  projectFacets?: TopicFacet[],
): Promise<{ query: string; params: Record<string, unknown> }[] | null> {
  if (!otherFacetTopics || otherFacetTopics.length === 0) return [];
  const referencedIds = new Set(otherFacetTopics.map((item) => item.facetId));
  const facets = (projectFacets ?? (await listTopicFacets(projectId))).filter(
    (facet) => referencedIds.has(facet.id),
  );
  const maps =
    facets.length > 0 ? await resolveFacetMaps(projectId, scope, facets) : [];
  const runByFacetId = new Map(
    maps.flatMap((map) =>
      map.run ? [[map.facet.id, map.run.id] as const] : [],
    ),
  );
  const timeRange: TopicTimeRange = {
    from: new Date(viewedWindow.from.getTime() - TRACE_START_SLACK_MS),
    to: new Date(viewedWindow.to.getTime() + TRACE_START_SLACK_MS),
  };
  const conditions: { query: string; params: Record<string, unknown> }[] = [];
  for (const [index, item] of otherFacetTopics.entries()) {
    const runId = runByFacetId.get(item.facetId);
    if (!runId) {
      if (item.operator === "any of") return null;
      continue;
    }
    conditions.push(
      currentTopicTraceIdsCondition(`crossFacet${index}`, {
        projectId,
        facetId: item.facetId,
        topicIds: item.topicIds,
        publishedRunIds: [runId],
        timeRange,
        negated: item.operator === "none of",
        traceIdColumn: "trace_id",
        requireLatestSummary: true,
      }),
    );
  }
  return conditions;
}

const TOPIC_TRACES_PAGE_SIZE = 50;

/**
 * One page of a facet's traces with their current summary and topic, newest
 * first. Filters run in ClickHouse; a short page with a cursor means the scan
 * budget ran out, not the end.
 */
export async function listTopicTraces(input: {
  projectId: string;
  facetId: string;
  ruleId?: string;
  analysisId?: string;
  topicIds?: { operator: "any of" | "none of"; values: string[] };
  statuses?: {
    operator: "any of" | "none of";
    values: (TopicAssignmentStatus | TopicSummaryState)[];
  };
  assigned?: boolean;
  traceId?: string;
  /** Topic filters on sibling facets within the same rule/snapshot. */
  otherFacetTopics?: CrossFacetTopicFilter[];
  /** Tracing filters on the trace, as a rule filter takes them. */
  filter?: FilterState;
  cursor?: TopicResultCursor;
}) {
  const conditions: TopicResultCondition[] = [];
  if (input.topicIds)
    conditions.push({ column: "topicId", match: input.topicIds });
  if (input.statuses)
    conditions.push({ column: "assignmentStatus", match: input.statuses });
  if (input.assigned !== undefined)
    conditions.push({ column: "assigned", match: input.assigned });
  if (input.traceId)
    conditions.push({
      column: "traceId",
      match: { operator: "any of", values: [input.traceId] },
    });
  const allFacets = await listTopicFacets(input.projectId);
  const facet = allFacets.find((item) => item.id === input.facetId);
  const [map] = facet
    ? await resolveFacetMaps(input.projectId, input, [facet])
    : [];
  if (!map || (map.membersOnly && !map.run))
    return { rows: [], nextCursor: null };
  const crossFacetConditions = await resolveCrossFacetTraceConditions(
    input.projectId,
    input,
    map.window,
    input.otherFacetTopics,
    allFacets,
  );
  if (crossFacetConditions === null) return { rows: [], nextCursor: null };
  const { run } = map;
  if (map.membersOnly)
    conditions.push({
      column: "assignmentStatus",
      match: { operator: "any of", values: ["assigned", "outlier"] },
    });
  const page = await listCurrentTopicSummaries({
    projectId: input.projectId,
    window: map.window,
    facetIds: [input.facetId],
    ...(run ? { publishedRunIds: [run.id] } : {}),
    conditions,
    candidateTraceFilters: crossFacetConditions,
    orderBy: "timestamp.desc",
    limit: TOPIC_TRACES_PAGE_SIZE,
    cursor: input.cursor,
    includeAssignment: true,
    truncateSummaries: false,
    // Same matching as a rule filter: any observation that starts within the margin after the trace.
    traceFilter: input.filter?.length
      ? ({ from, to, traceIds }) =>
          topicMatchingTraceIdsQuery(
            {
              projectId: input.projectId,
              filter: input.filter!,
              from,
              to: new Date(to.getTime() + TRACE_SPAN_MARGIN_MS),
              traceIds,
            },
            prisma,
          )
      : undefined,
  });
  const names = new Map(
    run?.topics.map((topic) => [topic.topicVersionId, topic.name]),
  );
  return {
    rows: page.rows.map((row) => {
      const topicVersionId = row.assignment?.topicVersionId;
      return {
        traceId: row.traceId,
        unitStartTime: row.timestamp.toISOString(),
        facetVersion: row.facetVersion,
        summary: row.summary,
        ...(row.labels.length > 0 ? { labels: row.labels } : {}),
        outcome: row.assignment?.status ?? row.state,
        topicId: row.assignment?.topicId ?? null,
        topicName: topicVersionId ? (names.get(topicVersionId) ?? null) : null,
      };
    }),
    nextCursor: page.next ?? null,
  };
}
