import {
  LangfuseNotFoundError,
  type FilterState,
  type Plan,
} from "@langfuse/shared";
import {
  getTopicResultCounts,
  InMemoryFilterService,
  listCurrentTopicAssignments,
  listCurrentTopicSummaries,
  logger,
  TOPIC_ASSIGNMENT_STATUSES,
  TOPIC_SUMMARY_STATES,
  type TopicAssignmentRow,
  type TopicResultCondition,
  type TopicResultCursor,
} from "@langfuse/shared/src/server";
import {
  TOPICS_MAX_TIME_RANGE_MS,
  type TopicDefinition,
  type TopicExecution,
  type TopicFacet,
  type TopicRule,
  type TopicRun,
  type TopicTimeRange,
} from "@langfuse/shared/topics";
import {
  getCurrentTopicMapRows,
  getTopicCreatorRunIds,
  getTopicExecutionQueueState,
  getTopicRule,
  getTopicRunRows,
  getTopicRuns,
  getTopicTraceUnitTimeRange,
  listTopicAnalysisExecutions,
  listTopicAnalysisHeaders,
  listTopicFacets,
  listTopicRules,
  readTopicExecution,
  STALE_OPEN_RUN_MS,
} from "@langfuse/shared/topics/server";
import { clampToDataAccessDays } from "@/src/features/entitlements/server/hasEntitlementLimit";
import { createStructuredPublicApiError } from "@/src/features/public-api/types/structuredPublicApiError";
import {
  encodeTopicResultCursor,
  type TopicMapKind,
} from "@/src/features/public-api/types/unstable-topics";

const DEFAULT_WINDOW_MS = 7 * 86_400_000;
// Counts and result lists scan every summary in the window; keep it at 30 days.
const MAX_WINDOW_MS = 30 * 86_400_000;
const LIVE_MAP_PREFIX = "live_";
const SNAPSHOT_MAP_PREFIX = "snapshot_";
// Name and kind filters match the newest snapshots; older ones need a mapId.
const MAX_MATCHED_SNAPSHOTS = 100;

export const toLiveMapId = (ruleId: string) => `${LIVE_MAP_PREFIX}${ruleId}`;
const toSnapshotMapId = (executionId: string) =>
  `${SNAPSHOT_MAP_PREFIX}${executionId}`;

export function parseTopicMapId(
  rawMapId: string,
): { kind: TopicMapKind; rawId: string } | null {
  // Map ids match case-insensitively; rule and execution ids are lowercase cuids.
  const mapId = rawMapId.toLowerCase();
  if (
    mapId.startsWith(LIVE_MAP_PREFIX) &&
    mapId.length > LIVE_MAP_PREFIX.length
  )
    return { kind: "live", rawId: mapId.slice(LIVE_MAP_PREFIX.length) };
  if (
    mapId.startsWith(SNAPSHOT_MAP_PREFIX) &&
    mapId.length > SNAPSHOT_MAP_PREFIX.length
  )
    return { kind: "snapshot", rawId: mapId.slice(SNAPSHOT_MAP_PREFIX.length) };
  return null;
}

type FilterType = FilterState[number]["type"];
type FilterColumns<T> = Record<
  string,
  { types: readonly FilterType[]; value: (row: T) => unknown }
>;

function invalidFilter(message: string, column: string, allowed: string[]) {
  return createStructuredPublicApiError({
    httpCode: 400,
    code: "invalid_query",
    message,
    details: { column, allowedValues: allowed },
  });
}

function lower(value: unknown): unknown {
  if (typeof value === "string") return value.toLowerCase();
  if (Array.isArray(value)) return value.map(lower);
  return value;
}

/** String matching on Topics routes is case-insensitive. */
function applyFilter<T>(
  rows: T[],
  filter: FilterState | undefined,
  columns: FilterColumns<T>,
): T[] {
  if (!filter || filter.length === 0) return rows;
  const names = Object.keys(columns);
  for (const condition of filter) {
    const column = Object.hasOwn(columns, condition.column)
      ? columns[condition.column]
      : undefined;
    if (!column)
      throw invalidFilter(
        `Unknown filter column "${condition.column}".`,
        condition.column,
        names,
      );
    if (!column.types.includes(condition.type))
      throw invalidFilter(
        `Filter column "${condition.column}" does not support type "${condition.type}".`,
        condition.column,
        [...column.types],
      );
  }
  const conditions = filter.map(
    (condition) =>
      ({
        ...condition,
        value: lower(condition.value),
      }) as FilterState[number],
  );
  return rows.filter((row) =>
    InMemoryFilterService.evaluateFilter(row, conditions, (data, name) =>
      lower(columns[name].value(data)),
    ),
  );
}

function mergeTopLevelFilters(
  base: FilterState | undefined,
  extras: Array<FilterState[number] | null | undefined>,
): FilterState {
  const merged: FilterState = [...(base ?? [])];
  for (const extra of extras) {
    if (extra) merged.push(extra);
  }
  return merged;
}

const eqStringOptions = (
  column: string,
  value: string | undefined,
): FilterState[number] | null =>
  value !== undefined
    ? { type: "stringOptions", column, operator: "any of", value: [value] }
    : null;

const eqBoolean = (
  column: string,
  value: boolean | undefined,
): FilterState[number] | null =>
  value !== undefined
    ? { type: "boolean", column, operator: "=", value }
    : null;

function paginate<T>(rows: T[], page: number, limit: number) {
  return {
    data: rows.slice((page - 1) * limit, page * limit),
    meta: {
      page,
      limit,
      totalItems: rows.length,
      totalPages: Math.ceil(rows.length / limit),
    },
  };
}

function resolveWindow(
  from?: Date,
  to?: Date,
  maxMs = MAX_WINDOW_MS,
): TopicTimeRange {
  const end = to ?? new Date();
  const start = from ?? new Date(end.getTime() - DEFAULT_WINDOW_MS);
  if (start >= end || end.getTime() - start.getTime() > maxMs)
    throw createStructuredPublicApiError({
      httpCode: 400,
      code: "invalid_query",
      message: `fromTimestamp must be before toTimestamp, and the window can span at most ${maxMs / 86_400_000} days.`,
    });
  return { from: start, to: end };
}

const windowKey = (window: TopicTimeRange) =>
  `${window.from.getTime()}:${window.to.getTime()}`;

/** A snapshot's own window clipped to the requested bounds; empty when they exclude it. */
const clipToBounds = (
  range: TopicTimeRange,
  bounds: { fromTimestamp?: Date; toTimestamp?: Date },
): TopicTimeRange => ({
  from: new Date(
    Math.max(range.from.getTime(), bounds.fromTimestamp?.getTime() ?? 0),
  ),
  to: new Date(
    Math.min(range.to.getTime(), bounds.toTimestamp?.getTime() ?? Infinity),
  ),
});

/** A facet is active when a live map uses it. */
async function loadRuleScope(projectId: string) {
  const rules = await listTopicRules(projectId);
  const ruleIdsFor = (facetId: string) =>
    rules.filter((rule) => rule.facetIds.includes(facetId)).map(({ id }) => id);
  return {
    rules,
    ruleIdsFor,
    isActive: (facetId: string) => ruleIdsFor(facetId).length > 0,
  };
}

type RuleScope = Awaited<ReturnType<typeof loadRuleScope>>;

type TopicMapFacetSummary = {
  facetId: string;
  facetName: string;
  facetVersion: number;
  clusteringRunId: string | null;
  outcome: string | null;
  completedAt: Date | null;
  topicCount: number;
};

type PublicTopicMap = {
  id: string;
  kind: TopicMapKind;
  name: string;
  enabled: boolean | null;
  status: string | null;
  filter: TopicRule["filter"];
  sampling: number | null;
  window: TopicTimeRange | null;
  facetIds: string[];
  lastRefitAt: Date | null;
  createdAt: Date | null;
  updatedAt: Date;
  facets: TopicMapFacetSummary[];
};

/** A run row lists parent topics too; the run's config holds how many. */
function leafTopicCount(run: { topicVersionIds: string[]; config: unknown }) {
  const parents = (run.config as { hierarchy?: { parents?: number } } | null)
    ?.hierarchy?.parents;
  return run.topicVersionIds.length - (parents ?? 0);
}

async function hydrateTopicMaps(params: {
  projectId: string;
  rules: TopicRule[];
  executions: TopicExecution[];
}): Promise<PublicTopicMap[]> {
  if (params.rules.length === 0 && params.executions.length === 0) return [];
  const allLiveFacetIds = [
    ...new Set(params.rules.flatMap((rule) => rule.facetIds)),
  ];
  const [facets, liveMapRows] = await Promise.all([
    listTopicFacets(params.projectId),
    allLiveFacetIds.length > 0
      ? getCurrentTopicMapRows(params.projectId, allLiveFacetIds)
      : Promise.resolve([]),
  ]);
  const facetById = new Map(facets.map((facet) => [facet.id, facet]));
  const liveRunByRuleAndFacet = new Map(
    liveMapRows.flatMap(({ ruleId, run }) =>
      ruleId ? [[`${ruleId}:${run.facetId}`, run] as const] : [],
    ),
  );
  // Topic counts come from the runs' ids, so no definitions are read.
  const snapshotRunsById = new Map(
    (
      await getTopicRunRows(
        params.projectId,
        params.executions.flatMap((execution) =>
          execution.facets.flatMap((f) => (f.runId ? [f.runId] : [])),
        ),
      )
    )
      .filter(({ status }) => status === "completed")
      .map((run) => [run.id, run]),
  );

  const liveMaps: PublicTopicMap[] = params.rules.map((rule) => {
    const mapFacets: TopicMapFacetSummary[] = rule.facetIds.map((facetId) => {
      const facet = facetById.get(facetId);
      const run = liveRunByRuleAndFacet.get(`${rule.id}:${facetId}`);
      return {
        facetId,
        facetName: facet?.name ?? facetId,
        facetVersion: run?.facetVersion ?? facet?.versions[0]?.version ?? 0,
        clusteringRunId: run?.id ?? null,
        outcome: null,
        completedAt: run?.finishedAt ?? null,
        topicCount: run ? leafTopicCount(run) : 0,
      };
    });
    let lastRefitAt: Date | null = null;
    for (const entry of mapFacets) {
      if (
        entry.completedAt &&
        (!lastRefitAt || entry.completedAt > lastRefitAt)
      ) {
        lastRefitAt = entry.completedAt;
      }
    }
    return {
      id: toLiveMapId(rule.id),
      kind: "live",
      name: rule.name,
      enabled: rule.enabled ?? true,
      status: null,
      filter: rule.filter,
      sampling: rule.sampling,
      window: null,
      facetIds: rule.facetIds,
      lastRefitAt,
      createdAt: rule.createdAt ? new Date(rule.createdAt) : null,
      updatedAt: new Date(rule.updatedAt),
      facets: mapFacets,
    };
  });

  const snapshotMaps: PublicTopicMap[] = params.executions.map((execution) => {
    const progressByFacet = new Map(
      execution.facets.map((f) => [f.facetId, f]),
    );
    const mapFacets: TopicMapFacetSummary[] = execution.input.facets.map(
      ({ facetId, version }) => {
        const facet = facetById.get(facetId);
        const progress = progressByFacet.get(facetId);
        const run = snapshotRunsById.get(progress?.runId ?? "");
        return {
          facetId,
          facetName: facet?.name ?? facetId,
          facetVersion: run?.facetVersion ?? progress?.facetVersion ?? version,
          clusteringRunId: run?.id ?? null,
          outcome: progress?.outcome ?? null,
          completedAt: run?.finishedAt ?? null,
          topicCount: run ? leafTopicCount(run) : 0,
        };
      },
    );
    return {
      id: toSnapshotMapId(execution.id),
      kind: "snapshot",
      name: execution.input.analysis.label,
      enabled: null,
      status: execution.status,
      filter: execution.input.analysis.filter,
      sampling: null,
      window: execution.input.timeRange,
      facetIds: execution.input.facets.map((facet) => facet.facetId),
      lastRefitAt: null,
      createdAt: new Date(execution.createdAt),
      updatedAt: new Date(execution.updatedAt),
      facets: mapFacets,
    };
  });

  return [...liveMaps, ...snapshotMaps];
}

type TopicMapSource = Pick<
  PublicTopicMap,
  "id" | "kind" | "name" | "enabled" | "status"
> & { rule?: TopicRule; executionId?: string };

const mapColumns: FilterColumns<TopicMapSource> = {
  id: { types: ["stringOptions"], value: (row) => row.id },
  kind: { types: ["stringOptions"], value: (row) => row.kind },
  name: { types: ["string", "stringOptions"], value: (row) => row.name },
  enabled: { types: ["boolean"], value: (row) => row.enabled },
  status: { types: ["stringOptions"], value: (row) => row.status },
};

/** Lists the project's live topic maps and one-off snapshot analyses. */
export async function listPublicTopicMaps(params: {
  projectId: string;
  kind?: TopicMapKind;
  name?: string;
  enabled?: boolean;
  status?: string;
  filter?: FilterState;
  page: number;
  limit: number;
}) {
  const filter = mergeTopLevelFilters(params.filter, [
    eqStringOptions("kind", params.kind),
    eqStringOptions("name", params.name),
    eqBoolean("enabled", params.enabled),
    eqStringOptions("status", params.status),
  ]);
  const [rules, analyses] = await Promise.all([
    params.kind === "snapshot"
      ? Promise.resolve([])
      : listTopicRules(params.projectId),
    params.kind === "live"
      ? Promise.resolve([])
      : listTopicAnalysisHeaders(params.projectId),
  ]);
  const sources: TopicMapSource[] = [
    ...rules.map((rule) => ({
      id: toLiveMapId(rule.id),
      kind: "live" as const,
      name: rule.name,
      enabled: rule.enabled ?? true,
      status: null,
      rule,
    })),
    ...analyses.map(({ id, label, status }) => ({
      id: toSnapshotMapId(id),
      kind: "snapshot" as const,
      name: label,
      enabled: null,
      status,
      executionId: id,
    })),
  ];
  // Every filter column is on the map itself, so only the page is hydrated.
  const page = paginate(
    applyFilter(sources, filter, mapColumns),
    params.page,
    params.limit,
  );
  const executions = await listTopicAnalysisExecutions(
    params.projectId,
    page.data.flatMap(({ executionId }) => (executionId ? [executionId] : [])),
  );
  return {
    ...page,
    data: await hydrateTopicMaps({
      projectId: params.projectId,
      rules: page.data.flatMap(({ rule }) => (rule ? [rule] : [])),
      executions,
    }),
  };
}

/** Detail and deletion must agree about interrupted jobs and resumed snapshots. */
export async function readPublicSnapshot(
  projectId: string,
  executionId: string,
): Promise<{ execution: TopicExecution; busy: boolean }> {
  const execution = await readTopicExecution(projectId, executionId);
  if (!execution) throw new LangfuseNotFoundError("Topic map not found.");
  if (execution.status === "completed") return { execution, busy: false };

  const state = await getTopicExecutionQueueState(execution).catch(
    (error: unknown) => {
      logger.warn("Could not verify Topics snapshot queue state", {
        projectId,
        executionId,
        error,
      });
      return "unknown" as const;
    },
  );
  if (state === "unknown") return { execution, busy: true };
  if (state !== "failed" && state !== "completed" && state !== "missing")
    return {
      execution: {
        ...execution,
        status: state === "active" ? "running" : "queued",
      },
      busy: true,
    };
  if (execution.status !== "queued" && execution.status !== "running")
    return { execution, busy: false };

  // Both initial dispatch and the handoff from summarizing to fitting write
  // Postgres before enqueueing. A fresh missing job can still be on its way.
  if (
    state === "missing" &&
    Date.now() - Date.parse(execution.updatedAt) < STALE_OPEN_RUN_MS
  )
    return { execution, busy: true };
  return { execution: { ...execution, status: "failed" }, busy: false };
}

export async function getPublicTopicMap(params: {
  projectId: string;
  mapId: string;
}) {
  const parsed = parseTopicMapId(params.mapId);
  if (!parsed) throw new LangfuseNotFoundError("Topic map not found.");
  if (parsed.kind === "live") {
    const rule = await getTopicRule(params.projectId, parsed.rawId);
    if (!rule) throw new LangfuseNotFoundError("Topic map not found.");
    const [map] = await hydrateTopicMaps({
      projectId: params.projectId,
      rules: [rule],
      executions: [],
    });
    return map;
  }
  const { execution } = await readPublicSnapshot(
    params.projectId,
    parsed.rawId,
  );
  const [map] = await hydrateTopicMaps({
    projectId: params.projectId,
    rules: [],
    executions: [execution],
  });
  return map;
}

function publicFacet(facet: TopicFacet, scope: RuleScope) {
  const version = facet.versions[0];
  return {
    id: facet.id,
    name: facet.name,
    description: facet.description,
    isBuiltIn: facet.isBuiltIn,
    active: scope.isActive(facet.id),
    liveMapIds: scope.ruleIdsFor(facet.id).map(toLiveMapId),
    version: version?.version ?? 0,
    prompt: version?.prompt ?? "",
  };
}

type PublicFacet = ReturnType<typeof publicFacet>;

const facetColumns: FilterColumns<PublicFacet> = {
  id: { types: ["stringOptions"], value: (row) => row.id },
  name: { types: ["string", "stringOptions"], value: (row) => row.name },
  description: { types: ["string"], value: (row) => row.description },
  isBuiltIn: { types: ["boolean"], value: (row) => row.isBuiltIn },
  active: { types: ["boolean"], value: (row) => row.active },
};

const hasActiveCondition = (filter: FilterState | undefined) =>
  filter?.some((condition) => condition.column === "active") ?? false;

async function loadPublicFacets(projectId: string) {
  const [facets, scope] = await Promise.all([
    listTopicFacets(projectId),
    loadRuleScope(projectId),
  ]);
  return facets.map((facet) => publicFacet(facet, scope));
}

/** Lists facets; only active facets unless `active` is set or filtered. */
export async function listPublicTopicFacets(params: {
  projectId: string;
  name?: string;
  active?: boolean;
  filter?: FilterState;
  page: number;
  limit: number;
}) {
  const combined = mergeTopLevelFilters(params.filter, [
    eqStringOptions("name", params.name),
    eqBoolean("active", params.active),
  ]);
  const facets = applyFilter(
    await loadPublicFacets(params.projectId),
    hasActiveCondition(combined)
      ? combined
      : [
          ...combined,
          { type: "boolean", column: "active", operator: "=", value: true },
        ],
    facetColumns,
  );
  return paginate(facets, params.page, params.limit);
}

export async function getPublicTopicFacet(params: {
  projectId: string;
  facetId: string;
}) {
  const [facets, scope] = await Promise.all([
    listTopicFacets(params.projectId),
    loadRuleScope(params.projectId),
  ]);
  const facet = facets.find(({ id }) => id === params.facetId);
  if (!facet) throw new LangfuseNotFoundError("Facet not found.");
  return {
    ...publicFacet(facet, scope),
    outputDefinition: facet.versions[0]?.outputDefinition ?? null,
    outputConfig: facet.outputConfig,
  };
}

type ResolvedMapTarget =
  | {
      mapId: string;
      mapKind: "live";
      mapName: string;
      rawId: string;
      rule: TopicRule;
    }
  | {
      mapId: string;
      mapKind: "snapshot";
      mapName: string;
      rawId: string;
      execution: TopicExecution;
    };

type LiveTarget = Extract<ResolvedMapTarget, { mapKind: "live" }>;
type SnapshotTarget = Extract<ResolvedMapTarget, { mapKind: "snapshot" }>;
const isLiveTarget = (target: ResolvedMapTarget): target is LiveTarget =>
  target.mapKind === "live";
const isSnapshotTarget = (
  target: ResolvedMapTarget,
): target is SnapshotTarget => target.mapKind === "snapshot";

const MAP_FILTER_COLUMNS = new Set(["mapId", "mapKind", "mapName"]);

const mapTargetColumns: FilterColumns<
  Pick<ResolvedMapTarget, "mapId" | "mapKind" | "mapName">
> = {
  mapId: { types: ["stringOptions"], value: (row) => row.mapId },
  mapKind: { types: ["stringOptions"], value: (row) => row.mapKind },
  mapName: { types: ["string", "stringOptions"], value: (row) => row.mapName },
};

function hasExplicitMapFilter(filter: FilterState): boolean {
  return filter.some((condition) => MAP_FILTER_COLUMNS.has(condition.column));
}

/**
 * Determines whether snapshot maps could possibly satisfy the map-level
 * filter conditions. Without explicit map targeting, routes default to live
 * maps only; with explicit targeting (`mapId`, `mapName`, `mapKind`), snapshots
 * are included unless the filter rules them out (e.g. `mapKind=live` or only
 * `live_` IDs).
 */
function shouldLoadSnapshots(filter: FilterState): boolean {
  if (!hasExplicitMapFilter(filter)) return false;
  for (const condition of filter) {
    if (
      condition.column === "mapKind" &&
      condition.type === "stringOptions" &&
      condition.operator === "any of" &&
      !condition.value.some((v) => v.toLowerCase() === "snapshot")
    ) {
      return false;
    }
    if (
      condition.column === "mapKind" &&
      condition.type === "stringOptions" &&
      condition.operator === "none of" &&
      condition.value.some((v) => v.toLowerCase() === "snapshot")
    ) {
      return false;
    }
    if (
      condition.column === "mapId" &&
      condition.type === "stringOptions" &&
      condition.operator === "any of" &&
      condition.value.length > 0 &&
      condition.value.every((id) => parseTopicMapId(id)?.kind === "live")
    ) {
      return false;
    }
  }
  return true;
}

/** Snapshots a map filter can match: named ids directly, else the newest analyses matching name and kind. */
async function matchingSnapshotIds(projectId: string, mapFilter: FilterState) {
  for (const condition of mapFilter)
    if (
      condition.column === "mapId" &&
      condition.type === "stringOptions" &&
      condition.operator === "any of"
    )
      return condition.value.flatMap((id) => {
        const parsed = parseTopicMapId(id);
        return parsed?.kind === "snapshot" ? [parsed.rawId] : [];
      });
  const analyses = (await listTopicAnalysisHeaders(projectId)).map(
    ({ id, label }) => ({
      id,
      mapId: toSnapshotMapId(id),
      mapKind: "snapshot" as const,
      mapName: label,
    }),
  );
  return applyFilter(analyses, mapFilter, mapTargetColumns)
    .slice(0, MAX_MATCHED_SNAPSHOTS)
    .map(({ id }) => id);
}

async function resolveMapTargets(params: {
  projectId: string;
  rules: TopicRule[];
  filter: FilterState;
}): Promise<ResolvedMapTarget[]> {
  const mapFilter = params.filter.filter((condition) =>
    MAP_FILTER_COLUMNS.has(condition.column),
  );
  const liveTargets: ResolvedMapTarget[] = params.rules.map((rule) => ({
    mapId: toLiveMapId(rule.id),
    mapKind: "live",
    mapName: rule.name,
    rawId: rule.id,
    rule,
  }));
  if (mapFilter.length === 0) return liveTargets;
  const snapshotTargets: ResolvedMapTarget[] = shouldLoadSnapshots(mapFilter)
    ? (
        await listTopicAnalysisExecutions(
          params.projectId,
          await matchingSnapshotIds(params.projectId, mapFilter),
        )
      ).map((execution) => ({
        mapId: toSnapshotMapId(execution.id),
        mapKind: "snapshot",
        mapName: execution.input.analysis.label,
        rawId: execution.id,
        execution,
      }))
    : [];
  return applyFilter(
    [...liveTargets, ...snapshotTargets],
    mapFilter,
    mapTargetColumns,
  );
}

type TopicFacetEntryMeta = {
  facet: { id: string; name: string; version: number };
  mapId: string;
  mapKind: TopicMapKind;
  mapName: string;
  rawId: string;
  window: TopicTimeRange;
  coversSnapshot: boolean;
  runId: string | null;
  snapshotProgress: TopicExecution["facets"][number] | null;
};

const facetSummaryColumns: FilterColumns<{
  facet: { id: string; name: string };
  mapId: string;
  mapKind: TopicMapKind;
  mapName: string;
}> = {
  facetId: { types: ["stringOptions"], value: (row) => row.facet.id },
  facetName: {
    types: ["string", "stringOptions"],
    value: (row) => row.facet.name,
  },
  mapId: { types: ["stringOptions"], value: (row) => row.mapId },
  mapKind: { types: ["stringOptions"], value: (row) => row.mapKind },
  mapName: { types: ["string", "stringOptions"], value: (row) => row.mapName },
};

type TopicsRequest = {
  projectId: string;
  fromTimestamp?: Date;
  toTimestamp?: Date;
  filter: FilterState;
  /** Counts only the entries whose run holds this topic, without status counts. */
  topicStableId?: string;
};

type TopicCounts = Awaited<ReturnType<typeof getTopicResultCounts>>[number];

const facetRef = (facet: TopicFacet) => ({
  id: facet.id,
  name: facet.name,
  version: facet.versions[0]?.version ?? 0,
});

async function liveTopicEntries(
  projectId: string,
  targets: LiveTarget[],
  facetById: Map<string, TopicFacet>,
  facetFilter: FilterState,
  window: TopicTimeRange,
): Promise<TopicFacetEntryMeta[]> {
  const currentRows = await getCurrentTopicMapRows(projectId, [
    ...new Set(targets.flatMap((target) => target.rule.facetIds)),
  ]);
  const runByRuleAndFacet = new Map(
    currentRows.flatMap(({ ruleId, run }) =>
      ruleId ? [[`${ruleId}:${run.facetId}`, run.id] as const] : [],
    ),
  );
  return targets.flatMap((target) => {
    const map = {
      mapId: target.mapId,
      mapKind: target.mapKind,
      mapName: target.mapName,
    };
    const targetFacets = target.rule.facetIds.flatMap((id) => {
      const facet = facetById.get(id);
      return facet ? [{ facet, ...map }] : [];
    });
    return applyFilter(targetFacets, facetFilter, facetSummaryColumns).map(
      ({ facet }) => ({
        facet: facetRef(facet),
        ...map,
        rawId: target.rawId,
        window,
        coversSnapshot: false,
        runId: runByRuleAndFacet.get(`${target.rawId}:${facet.id}`) ?? null,
        snapshotProgress: null,
      }),
    );
  });
}

/** Each snapshot's window clipped to the requested bounds; a snapshot clipped away is skipped. */
function snapshotTopicEntries(
  targets: SnapshotTarget[],
  facetById: Map<string, TopicFacet>,
  facetFilter: FilterState,
  bounds: { fromTimestamp?: Date; toTimestamp?: Date },
): TopicFacetEntryMeta[] {
  return targets.flatMap((target) => {
    const range = target.execution.input.timeRange;
    const window = clipToBounds(range, bounds);
    if (window.from >= window.to) return [];
    const coversSnapshot = windowKey(window) === windowKey(range);
    const map = {
      mapId: target.mapId,
      mapKind: target.mapKind,
      mapName: target.mapName,
    };
    const progressByFacet = new Map(
      target.execution.facets.map((progress) => [progress.facetId, progress]),
    );
    const targetFacets = target.execution.input.facets.map(
      ({ facetId, version }) => ({
        facet: {
          id: facetId,
          name: facetById.get(facetId)?.name ?? facetId,
          version,
        },
        ...map,
      }),
    );
    return applyFilter(targetFacets, facetFilter, facetSummaryColumns).map(
      ({ facet }) => {
        const progress = progressByFacet.get(facet.id) ?? null;
        return {
          facet,
          ...map,
          rawId: target.rawId,
          window,
          coversSnapshot,
          runId: progress?.runId ?? null,
          snapshotProgress: progress,
        };
      },
    );
  });
}

/**
 * Counts per entry, aligned by index. A snapshot run's assignments all lie inside
 * its own window, so one read over the windows' bounds counts every snapshot
 * exactly; live maps share one window.
 */
async function countTopicEntries(
  projectId: string,
  entries: TopicFacetEntryMeta[],
  runsById: Map<string, TopicRun>,
  topicStableId: string | undefined,
): Promise<TopicCounts[]> {
  const snapshotWindows = entries
    .filter(({ mapKind }) => mapKind === "snapshot")
    .map(({ window }) => window);
  const snapshotBounds: TopicTimeRange | null =
    snapshotWindows.length > 0
      ? {
          from: new Date(
            Math.min(...snapshotWindows.map(({ from }) => from.getTime())),
          ),
          to: new Date(
            Math.max(...snapshotWindows.map(({ to }) => to.getTime())),
          ),
        }
      : null;
  const groups = new Map<
    string,
    { window: TopicTimeRange; indices: number[] }
  >();
  entries.forEach((entry, index) => {
    const window =
      entry.mapKind === "snapshot" && snapshotBounds
        ? snapshotBounds
        : entry.window;
    const group = groups.get(windowKey(window)) ?? { window, indices: [] };
    group.indices.push(index);
    groups.set(windowKey(window), group);
  });

  const counts: TopicCounts[] = [];
  await Promise.all(
    [...groups.values()].map(async ({ window, indices }) => {
      const results = await getTopicResultCounts({
        projectId,
        window,
        facets: indices.map((index) => {
          const entry = entries[index];
          return {
            facetId: entry.facet.id,
            version:
              runsById.get(entry.runId ?? "")?.facetVersion ??
              entry.facet.version,
            runId: entry.runId,
            ...(entry.mapKind === "live" ? { ruleId: entry.rawId } : {}),
            ...(entry.mapKind === "snapshot" || topicStableId
              ? { skipSummaryCounts: true }
              : {}),
          };
        }),
      });
      indices.forEach((entryIndex, i) => {
        counts[entryIndex] = results[i];
      });
    }),
  );
  return counts;
}

function entryStatusCounts(
  entry: TopicFacetEntryMeta,
  counts: TopicCounts | undefined,
) {
  const assigned = {
    assigned: counts?.assigned ?? 0,
    outlier: counts?.outliers ?? 0,
  };
  if (entry.mapKind !== "snapshot")
    return {
      ...assigned,
      awaitingMap: counts?.awaiting ?? 0,
      notApplicable: counts?.notApplicable ?? 0,
      insufficientInput: counts?.insufficientInput ?? 0,
      emptyInput: counts?.emptyInput ?? 0,
      inputTooLarge: counts?.inputTooLarge ?? 0,
    };
  // A snapshot's skipped traces are known only for its whole window, from its run.
  const progress = entry.coversSnapshot
    ? entry.snapshotProgress?.counts
    : undefined;
  return {
    ...assigned,
    awaitingMap: 0,
    notApplicable: progress?.nonApplicable ?? 0,
    insufficientInput: progress?.insufficientInput ?? 0,
    emptyInput: 0,
    inputTooLarge: 0,
  };
}

function buildTopicEntry(
  entry: TopicFacetEntryMeta,
  run: TopicRun | undefined,
  counts: TopicCounts | undefined,
) {
  const facet = {
    ...entry.facet,
    version: run?.facetVersion ?? entry.facet.version,
  };
  const map = {
    mapId: entry.mapId,
    mapKind: entry.mapKind,
    mapName: entry.mapName,
  };
  const topicCounts = new Map(
    (counts?.topics ?? []).map((topic) => [topic.topicId, topic.count]),
  );
  return {
    summary: {
      facet,
      ...map,
      clusteringRunId: run?.id ?? null,
      window: entry.window,
      counts: entryStatusCounts(entry, counts),
    },
    current: run
      ? run.topics.map((topic) => ({
          stableId: topic.topicId,
          versionId: topic.topicVersionId,
          name: topic.name,
          description: topic.description,
          facet,
          ...map,
          clusteringRunId: run.id,
          traceCount: topicCounts.get(topic.topicId) ?? 0,
        }))
      : [],
  };
}

/** The entries' shared window (null when they differ), else the window the request implies. */
function topicListWindow(
  params: TopicsRequest,
  entries: TopicFacetEntryMeta[],
  targets: ResolvedMapTarget[],
  requested: TopicTimeRange | null,
): TopicTimeRange | null {
  const windows = new Set(entries.map(({ window }) => windowKey(window)));
  if (windows.size > 0) return windows.size === 1 ? entries[0].window : null;
  if (requested) return requested;
  if (params.fromTimestamp || params.toTimestamp) return null;
  const [only] = targets;
  if (targets.length === 1 && only.mapKind === "snapshot")
    return only.execution.input.timeRange;
  return targets.some(isLiveTarget) ? resolveWindow() : null;
}

async function loadPublicTopics(params: TopicsRequest) {
  const [facets, scope] = await Promise.all([
    listTopicFacets(params.projectId),
    loadRuleScope(params.projectId),
  ]);
  const facetById = new Map(facets.map((facet) => [facet.id, facet]));
  const targets = await resolveMapTargets({
    projectId: params.projectId,
    rules: scope.rules,
    filter: params.filter,
  });
  const facetFilter = params.filter.filter(
    ({ column }) => column === "facetId" || column === "facetName",
  );
  const liveTargets = targets.filter(isLiveTarget);
  const liveWindow =
    liveTargets.length > 0
      ? resolveWindow(params.fromTimestamp, params.toTimestamp)
      : null;
  // The cap applies to the caller's range; a single bound only clips snapshots.
  const requestedWindow =
    params.fromTimestamp && params.toTimestamp
      ? resolveWindow(params.fromTimestamp, params.toTimestamp)
      : null;

  let entries = liveWindow
    ? await liveTopicEntries(
        params.projectId,
        liveTargets,
        facetById,
        facetFilter,
        liveWindow,
      )
    : [];
  entries.push(
    ...snapshotTopicEntries(
      targets.filter(isSnapshotTarget),
      facetById,
      facetFilter,
      params,
    ),
  );

  const runIds = [
    ...new Set(entries.flatMap(({ runId }) => (runId ? [runId] : []))),
  ];
  // A failed or unfinished snapshot run can hold partial topics and assignments.
  const completedRunIds = (await getTopicRunRows(params.projectId, runIds))
    .filter(({ status }) => status === "completed")
    .map(({ id }) => id);
  // Parent topics only group leaves; the API lists leaves.
  const runsById = new Map(
    (await getTopicRuns(params.projectId, completedRunIds)).map((run) => [
      run.id,
      { ...run, topics: run.topics.filter(({ type }) => type !== "parent") },
    ]),
  );
  entries = entries.map((entry) =>
    runsById.has(entry.runId ?? "") ? entry : { ...entry, runId: null },
  );
  const { topicStableId } = params;
  if (topicStableId)
    entries = entries.filter((entry) =>
      runsById
        .get(entry.runId ?? "")
        ?.topics.some(({ topicId }) => topicId === topicStableId),
    );
  const counts = await countTopicEntries(
    params.projectId,
    entries,
    runsById,
    topicStableId,
  );
  return {
    window: topicListWindow(
      params,
      entries,
      targets,
      liveWindow ?? requestedWindow,
    ),
    entries: entries.map((entry, index) =>
      buildTopicEntry(entry, runsById.get(entry.runId ?? ""), counts[index]),
    ),
  };
}

type PublicTopic = Awaited<
  ReturnType<typeof loadPublicTopics>
>["entries"][number]["current"][number];

const topicColumns: FilterColumns<PublicTopic> = {
  ...facetSummaryColumns,
  stableId: { types: ["stringOptions"], value: (row) => row.stableId },
  name: { types: ["string", "stringOptions"], value: (row) => row.name },
};

const topicOrder = {
  "traceCount.desc": (a: PublicTopic, b: PublicTopic) =>
    b.traceCount - a.traceCount || a.name.localeCompare(b.name),
  "traceCount.asc": (a: PublicTopic, b: PublicTopic) =>
    a.traceCount - b.traceCount || a.name.localeCompare(b.name),
  "name.asc": (a: PublicTopic, b: PublicTopic) => a.name.localeCompare(b.name),
  "name.desc": (a: PublicTopic, b: PublicTopic) => b.name.localeCompare(a.name),
};

/**
 * Lists the topics of each matched map's current serving runs; retired topics
 * are not listed. Defaults to all live maps when no map filter is passed.
 */
export async function listPublicTopics(params: {
  projectId: string;
  fromTimestamp?: Date;
  toTimestamp?: Date;
  mapId?: string;
  mapName?: string;
  mapKind?: TopicMapKind;
  facetId?: string;
  facetName?: string;
  filter?: FilterState;
  orderBy: keyof typeof topicOrder;
  page: number;
  limit: number;
}) {
  const combinedFilter = mergeTopLevelFilters(params.filter, [
    eqStringOptions("mapId", params.mapId),
    eqStringOptions("mapName", params.mapName),
    eqStringOptions("mapKind", params.mapKind),
    eqStringOptions("facetId", params.facetId),
    eqStringOptions("facetName", params.facetName),
  ]);
  // Validate filter columns/types before running map/count reads so invalid filters fail fast.
  applyFilter<PublicTopic>([], combinedFilter, topicColumns);

  const { window, entries } = await loadPublicTopics({
    projectId: params.projectId,
    fromTimestamp: params.fromTimestamp,
    toTimestamp: params.toTimestamp,
    filter: combinedFilter,
  });
  const topics = applyFilter(
    entries.flatMap(({ current }) => current),
    combinedFilter,
    topicColumns,
  ).sort(topicOrder[params.orderBy]);
  return {
    window,
    facets: entries.map(({ summary }) => summary),
    ...paginate(topics, params.page, params.limit),
  };
}

const TOPIC_RESULT_FILTER_LIMITS = {
  conditions: 20,
  values: 1000,
  // Each trace id reads its own granules; 100 keeps a lookup near one page's cost.
  traceIds: 100,
  stringLength: 1000,
};

const SUMMARY_COLUMNS = {
  traceId: ["stringOptions"],
  facetId: ["stringOptions"],
  facetName: ["stringOptions"],
  mapId: ["stringOptions"],
  mapKind: ["stringOptions"],
  mapName: ["string", "stringOptions"],
  environment: ["stringOptions"],
  timestamp: ["datetime"],
  createdAt: ["datetime"],
  state: ["stringOptions"],
  topicStableId: ["stringOptions"],
  topicName: ["stringOptions"],
  assignmentStatus: ["stringOptions"],
} satisfies Record<string, FilterType[]>;

const ASSIGNMENT_COLUMNS = {
  traceId: ["stringOptions"],
  facetId: ["stringOptions"],
  facetName: ["stringOptions"],
  mapId: ["stringOptions"],
  mapKind: ["stringOptions"],
  mapName: ["string", "stringOptions"],
  environment: ["stringOptions"],
  timestamp: ["datetime"],
  createdAt: ["datetime"],
  topicStableId: ["stringOptions"],
  topicName: ["stringOptions"],
  status: ["stringOptions"],
} satisfies Record<string, FilterType[]>;

function checkFilterLimits(filter: FilterState) {
  if (filter.length > TOPIC_RESULT_FILTER_LIMITS.conditions)
    throw createStructuredPublicApiError({
      httpCode: 400,
      code: "invalid_query",
      message: `At most ${TOPIC_RESULT_FILTER_LIMITS.conditions} filter conditions are allowed.`,
    });
  for (const condition of filter) {
    const values = Array.isArray(condition.value)
      ? condition.value
      : [condition.value];
    if (
      condition.column === "traceId" &&
      values.length > TOPIC_RESULT_FILTER_LIMITS.traceIds
    )
      throw createStructuredPublicApiError({
        httpCode: 400,
        code: "invalid_query",
        message: `Filter "traceId" allows at most ${TOPIC_RESULT_FILTER_LIMITS.traceIds} trace ids.`,
        details: { column: condition.column },
      });
    if (
      values.length > TOPIC_RESULT_FILTER_LIMITS.values ||
      values.some(
        (value) =>
          typeof value === "string" &&
          value.length > TOPIC_RESULT_FILTER_LIMITS.stringLength,
      )
    )
      throw createStructuredPublicApiError({
        httpCode: 400,
        code: "invalid_query",
        message: `Filter "${condition.column}" allows at most ${TOPIC_RESULT_FILTER_LIMITS.values} values of up to ${TOPIC_RESULT_FILTER_LIMITS.stringLength} characters.`,
        details: { column: condition.column },
      });
  }
}

function checkValues<T extends string>(
  column: string,
  values: string[],
  allowed: readonly T[],
): T[] {
  const invalid = values.find((value) => !allowed.includes(value as T));
  if (invalid !== undefined || values.length === 0)
    throw invalidFilter(`Unknown ${column} value "${invalid ?? ""}".`, column, [
      ...allowed,
    ]);
  return values as T[];
}

type RunMapInfo = {
  mapId: string;
  mapKind: TopicMapKind;
  mapName: string;
};

type ResolvedResultScope = {
  targets: ResolvedMapTarget[];
  /** All facet IDs belonging to the matched maps. */
  candidateFacetIds: string[];
  /** Serving run IDs across the matched maps, restricted to selected facets. */
  runIdsByFacet: Map<string, string[]>;
  /** Metadata for enriching assignment rows by their clusteringRunId. */
  mapInfoByRunId: Map<string, RunMapInfo>;
};

async function resolveResultScope(params: {
  projectId: string;
  facets: TopicFacet[];
  scope: RuleScope;
  filter: FilterState;
}): Promise<ResolvedResultScope> {
  const targets = await resolveMapTargets({
    projectId: params.projectId,
    rules: params.scope.rules,
    filter: params.filter,
  });

  const runIdsByFacet = new Map<string, string[]>();
  const mapInfoByRunId = new Map<string, RunMapInfo>();

  const recordRun = (facetId: string, runId: string, info: RunMapInfo) => {
    const existing = runIdsByFacet.get(facetId) ?? [];
    if (!existing.includes(runId)) existing.push(runId);
    runIdsByFacet.set(facetId, existing);
    mapInfoByRunId.set(runId, info);
  };

  const facetIdSet = new Set<string>();
  const liveTargets = targets.filter(isLiveTarget);
  const snapshotTargets = targets.filter(isSnapshotTarget);

  if (liveTargets.length > 0) {
    const liveFacetIds = [
      ...new Set(liveTargets.flatMap((target) => target.rule.facetIds)),
    ];
    for (const id of liveFacetIds) facetIdSet.add(id);
    const liveTargetByRawId = new Map(
      liveTargets.map((target) => [target.rawId, target]),
    );
    const currentRows = await getCurrentTopicMapRows(
      params.projectId,
      liveFacetIds,
    );
    for (const row of currentRows) {
      if (!row.ruleId) continue;
      const target = liveTargetByRawId.get(row.ruleId);
      if (!target || !target.rule.facetIds.includes(row.run.facetId)) continue;
      recordRun(row.run.facetId, row.run.id, {
        mapId: target.mapId,
        mapKind: target.mapKind,
        mapName: target.mapName,
      });
    }
  }

  // Only completed snapshot runs: a failed one can hold partial assignments.
  const completedSnapshotRuns = new Set(
    (
      await getTopicRunRows(
        params.projectId,
        snapshotTargets.flatMap(({ execution }) =>
          execution.facets.flatMap(({ runId }) => (runId ? [runId] : [])),
        ),
      )
    )
      .filter(({ status }) => status === "completed")
      .map(({ id }) => id),
  );
  for (const target of snapshotTargets) {
    for (const facet of target.execution.input.facets) {
      facetIdSet.add(facet.facetId);
    }
    for (const progress of target.execution.facets) {
      if (!progress.runId || !completedSnapshotRuns.has(progress.runId))
        continue;
      recordRun(progress.facetId, progress.runId, {
        mapId: target.mapId,
        mapKind: target.mapKind,
        mapName: target.mapName,
      });
    }
  }

  return {
    targets,
    candidateFacetIds: [...facetIdSet],
    runIdsByFacet,
    mapInfoByRunId,
  };
}

/**
 * Translates the public filter into reader conditions and the facets to scan.
 * Map conditions were already evaluated in `resolveResultScope`; facet and
 * topic conditions further narrow the scanned facets. Returns `null` when the
 * filter can match nothing.
 */
async function topicResultQuery(params: {
  projectId: string;
  filter: FilterState;
  columns: Record<string, FilterType[]>;
  facets: TopicFacet[];
  resultScope: ResolvedResultScope;
}): Promise<{ conditions: TopicResultCondition[]; facetIds: string[] } | null> {
  let facetIds = [...params.resultScope.candidateFacetIds];
  const narrow = (ids: string[], operator: "any of" | "none of") => {
    const set = new Set(ids);
    facetIds = facetIds.filter((id) =>
      operator === "any of" ? set.has(id) : !set.has(id),
    );
  };
  const conditions: TopicResultCondition[] = [];

  let topicsPromise: Promise<Map<string, TopicDefinition[]>> | undefined;
  const scopedTopics = () => {
    if (!topicsPromise) {
      const runIds = [
        ...new Set([...params.resultScope.runIdsByFacet.values()].flat()),
      ];
      topicsPromise = (
        runIds.length > 0
          ? getTopicRuns(params.projectId, runIds)
          : Promise.resolve([])
      ).then((runs) => {
        const byFacet = new Map<string, TopicDefinition[]>();
        for (const run of runs) {
          const list = byFacet.get(run.facetId) ?? [];
          list.push(...run.topics);
          byFacet.set(run.facetId, list);
        }
        return byFacet;
      });
    }
    return topicsPromise;
  };
  const topicOwners = async (topicIds: string[]) => {
    const owners = new Map<string, Set<string>>();
    for (const [facetId, definitions] of await scopedTopics()) {
      for (const topic of definitions) {
        const set = owners.get(topic.topicId) ?? new Set<string>();
        set.add(facetId);
        owners.set(topic.topicId, set);
      }
    }
    return topicIds.every((id) => owners.has(id))
      ? [...new Set(topicIds.flatMap((id) => [...(owners.get(id) ?? [])]))]
      : null;
  };

  for (const condition of params.filter) {
    const types = Object.hasOwn(params.columns, condition.column)
      ? params.columns[condition.column]
      : undefined;
    if (!types)
      throw invalidFilter(
        `Unknown filter column "${condition.column}".`,
        condition.column,
        Object.keys(params.columns),
      );
    if (!types.includes(condition.type))
      throw invalidFilter(
        `Filter column "${condition.column}" does not support type "${condition.type}".`,
        condition.column,
        types,
      );
    const column = condition.column;

    // Map conditions were already resolved via `resolveResultScope`.
    if (MAP_FILTER_COLUMNS.has(column)) continue;

    if (condition.type === "datetime") {
      conditions.push({
        column: column as "timestamp" | "createdAt",
        match: { operator: condition.operator, value: condition.value },
      });
      continue;
    }
    if (condition.type !== "stringOptions") continue;
    const { operator, value: values } = condition;

    switch (column) {
      case "facetId":
        narrow(values, operator);
        break;
      case "facetName": {
        const names = new Set(values.map((name) => name.toLowerCase()));
        narrow(
          params.facets
            .filter(({ name }) => names.has(name.toLowerCase()))
            .map(({ id }) => id),
          operator,
        );
        break;
      }
      case "state":
        conditions.push({
          column: "state",
          match: {
            operator,
            values: checkValues(column, values, TOPIC_SUMMARY_STATES),
          },
        });
        break;
      case "status":
      case "assignmentStatus": {
        if (operator !== "any of")
          throw invalidFilter(
            `Filter column "${column}" supports only "any of".`,
            column,
            ["any of"],
          );
        const allowed =
          column === "status"
            ? (["assigned", "outlier"] as const)
            : TOPIC_ASSIGNMENT_STATUSES;
        conditions.push({
          column: "assignmentStatus",
          match: { operator, values: checkValues(column, values, allowed) },
        });
        break;
      }
      case "topicName": {
        const names = new Set(values.map((name) => name.toLowerCase()));
        const topicIds = [...(await scopedTopics()).values()]
          .flat()
          .filter((topic) => names.has(topic.name.toLowerCase()))
          .map((topic) => topic.topicId);
        if (topicIds.length === 0) {
          if (operator === "any of") return null;
          break;
        }
        if (operator === "any of")
          narrow((await topicOwners(topicIds)) ?? facetIds, operator);
        conditions.push({
          column: "topicId",
          match: { operator, values: [...new Set(topicIds)] },
        });
        break;
      }
      case "topicStableId": {
        if (operator === "any of")
          narrow((await topicOwners(values)) ?? facetIds, operator);
        conditions.push({ column: "topicId", match: { operator, values } });
        break;
      }
      case "traceId":
      case "environment":
        conditions.push({ column, match: { operator, values } });
        break;
    }
  }
  return facetIds.length > 0 ? { conditions, facetIds } : null;
}

type ResultListParams = {
  projectId: string;
  plan: Plan | null;
  fromTimestamp?: Date;
  toTimestamp?: Date;
  mapId?: string;
  mapName?: string;
  mapKind?: TopicMapKind;
  facetId?: string;
  facetName?: string;
  topicStableId?: string;
  topicName?: string;
  traceId?: string;
  filter?: FilterState;
  orderBy: "timestamp.desc" | "timestamp.asc";
  limit: number;
  cursor?: TopicResultCursor;
};

function clampWindowToPlan(window: TopicTimeRange, plan: Plan | null) {
  const effectiveFrom =
    clampToDataAccessDays({ plan, fromTimestamp: window.from })
      .effectiveFromTimestamp ?? window.from;
  return { from: effectiveFrom, to: window.to };
}

/**
 * The read window: explicit timestamps (at most 30 days); for a `traceId` lookup,
 * the traces' own time within 93 days; otherwise the matched maps' window (the
 * default for live maps, a snapshot's own range). Maps with different windows
 * need a `mapId` or timestamps.
 */
async function resolveResultWindow(params: {
  projectId: string;
  plan: Plan | null;
  fromTimestamp?: Date;
  toTimestamp?: Date;
  filter: FilterState;
  targets: ResolvedMapTarget[];
  selectedFacetIds: string[];
}): Promise<TopicTimeRange> {
  if (params.fromTimestamp && params.toTimestamp)
    return clampWindowToPlan(
      resolveWindow(params.fromTimestamp, params.toTimestamp),
      params.plan,
    );
  // Live maps read the default window, or up to 30 days from a single bound.
  // Computed once, so every live map shares the same clock reading.
  let live: TopicTimeRange | undefined;
  const liveWindow = () => {
    if (!live)
      live = clampWindowToPlan(
        resolveWindow(params.fromTimestamp, params.toTimestamp),
        params.plan,
      );
    return live;
  };
  const defaultWindow = clampWindowToPlan(resolveWindow(), params.plan);

  const traceIds = params.filter.find(
    (condition) =>
      condition.column === "traceId" &&
      condition.type === "stringOptions" &&
      condition.operator === "any of",
  )?.value;
  const hasBound = Boolean(params.fromTimestamp || params.toTimestamp);
  if (!hasBound && Array.isArray(traceIds) && traceIds.length > 0) {
    const floor93d = clampWindowToPlan(
      {
        from: new Date(defaultWindow.to.getTime() - TOPICS_MAX_TIME_RANGE_MS),
        to: defaultWindow.to,
      },
      params.plan,
    );
    return (
      (await getTopicTraceUnitTimeRange(
        params.projectId,
        traceIds.map(String),
        floor93d,
      )) ?? defaultWindow
    );
  }

  const selected = new Set(params.selectedFacetIds);
  const windows = new Map<string, TopicTimeRange>();
  let empty: TopicTimeRange | undefined;
  for (const target of params.targets) {
    const facetIds = isLiveTarget(target)
      ? target.rule.facetIds
      : target.execution.input.facets.map(({ facetId }) => facetId);
    if (!facetIds.some((id) => selected.has(id))) continue;
    const window = isLiveTarget(target)
      ? liveWindow()
      : clampWindowToPlan(
          clipToBounds(target.execution.input.timeRange, params),
          params.plan,
        );
    // A snapshot outside the bound or the plan's data access reads nothing.
    if (window.from < window.to) windows.set(windowKey(window), window);
    else empty = window;
  }
  if (windows.size > 1)
    throw createStructuredPublicApiError({
      httpCode: 400,
      code: "invalid_query",
      message: `The matched maps cover ${windows.size} different time windows. Pass one mapId, or fromTimestamp and toTimestamp.`,
      details: {
        column: "mapId",
        allowedValues: params.targets.map((target) => target.mapId),
      },
    });
  if (windows.size > 0) return [...windows.values()][0];
  if (empty) return empty;
  if (params.targets.some(isLiveTarget)) return liveWindow();
  // No live map matched: read nothing rather than apply the live window's cap.
  const at = params.fromTimestamp ?? params.toTimestamp ?? new Date();
  return { from: at, to: at };
}

async function prepareResultList(
  params: ResultListParams & {
    status?: string;
    state?: string;
    assignmentStatus?: string;
  },
  columns: Record<string, FilterType[]>,
) {
  // Before any read, so rejected filters never reach ClickHouse.
  checkFilterLimits(params.filter ?? []);
  const combinedFilter = mergeTopLevelFilters(params.filter, [
    eqStringOptions("mapId", params.mapId),
    eqStringOptions("mapName", params.mapName),
    eqStringOptions("mapKind", params.mapKind),
    eqStringOptions("facetId", params.facetId),
    eqStringOptions("facetName", params.facetName),
    eqStringOptions("topicStableId", params.topicStableId),
    eqStringOptions("topicName", params.topicName),
    eqStringOptions("traceId", params.traceId),
    eqStringOptions("status", params.status),
    eqStringOptions("state", params.state),
    eqStringOptions("assignmentStatus", params.assignmentStatus),
  ]);

  // Validate columns/types before resolving maps so bad columns fail fast.
  for (const condition of combinedFilter) {
    const types = Object.hasOwn(columns, condition.column)
      ? columns[condition.column]
      : undefined;
    if (!types)
      throw invalidFilter(
        `Unknown filter column "${condition.column}".`,
        condition.column,
        Object.keys(columns),
      );
    if (!types.includes(condition.type))
      throw invalidFilter(
        `Filter column "${condition.column}" does not support type "${condition.type}".`,
        condition.column,
        types,
      );
  }

  const [facets, scope] = await Promise.all([
    listTopicFacets(params.projectId),
    loadRuleScope(params.projectId),
  ]);
  const resultScope = await resolveResultScope({
    projectId: params.projectId,
    facets,
    scope,
    filter: combinedFilter,
  });
  const query = await topicResultQuery({
    projectId: params.projectId,
    filter: combinedFilter,
    columns,
    facets,
    resultScope,
  });

  const window = await resolveResultWindow({
    projectId: params.projectId,
    plan: params.plan,
    fromTimestamp: params.fromTimestamp,
    toTimestamp: params.toTimestamp,
    filter: combinedFilter,
    targets: resultScope.targets,
    selectedFacetIds: query?.facetIds ?? [],
  });
  const facetsById = new Map(facets.map((facet) => [facet.id, facet]));
  if (!query || window.from >= window.to)
    return { facets: facetsById, resultScope, window, readerInput: null };

  const targets = resultScope.targets;
  const completedMapIds = new Set(
    [...resultScope.mapInfoByRunId.values()].map(({ mapId }) => mapId),
  );
  return {
    facets: facetsById,
    resultScope,
    window,
    readerInput: {
      projectId: params.projectId,
      window,
      facetIds: query.facetIds,
      conditions: query.conditions,
      orderBy: params.orderBy,
      limit: params.limit,
      cursor: params.cursor,
      publishedRunIds: [
        ...new Set(
          query.facetIds.flatMap(
            (facetId) => resultScope.runIdsByFacet.get(facetId) ?? [],
          ),
        ),
      ],
      // Scope even a single live map: snapshots also write summaries of its facets.
      summaryScope: {
        ruleIds: targets.filter(isLiveTarget).map(({ rawId }) => rawId),
        // Only snapshots with a completed run, as topic and assignment reads.
        executionIds: targets
          .filter(isSnapshotTarget)
          .filter(({ mapId }) => completedMapIds.has(mapId))
          .map(({ rawId }) => rawId),
      },
    },
  };
}

const resultMeta = (next?: TopicResultCursor, rows = 0, limit = 0) => ({
  cursor: next ? encodeTopicResultCursor(next) : null,
  ...(next && rows < limit
    ? {
        comment:
          "This page is shorter than limit because the scan budget ran out; it does not indicate completion. Continue with meta.cursor.",
      }
    : {}),
});

/** Lists the current summary per trace and facet; filtering and pagination run in ClickHouse. */
export async function listPublicTopicSummaries(
  params: ResultListParams & {
    state?: string;
    assignmentStatus?: string;
    truncateSummaries: boolean;
  },
) {
  const { facets, window, readerInput } = await prepareResultList(
    params,
    SUMMARY_COLUMNS,
  );
  if (!readerInput) return { window, data: [], meta: resultMeta() };
  const result = await listCurrentTopicSummaries({
    ...readerInput,
    truncateSummaries: params.truncateSummaries,
  });
  return {
    window,
    data: result.rows.map((row) => ({
      traceId: row.traceId,
      traceName: row.traceName,
      environment: row.environment,
      timestamp: row.timestamp,
      facetId: row.facetId,
      facetName: facets.get(row.facetId)?.name ?? "",
      facetVersion: row.facetVersion,
      state: row.state,
      summary: row.state === "complete" ? row.summary : null,
      summaryTruncated: row.summaryTruncated,
      createdAt: row.createdAt,
    })),
    meta: resultMeta(result.next, result.rows.length, params.limit),
  };
}

/** Topic names by version id, from the runs that assigned them. */
async function topicNamesForAssignments(
  projectId: string,
  rows: TopicAssignmentRow[],
) {
  const runIds = [
    ...new Set(rows.flatMap(({ runId }) => (runId ? [runId] : []))),
  ];
  if (runIds.length === 0) return new Map<string, string>();
  const runs = await getTopicRuns(projectId, runIds);
  return new Map(
    runs
      .flatMap(({ topics }) => topics)
      .map((topic) => [topic.topicVersionId, topic.name]),
  );
}

/** Lists the current assignment (assigned or outlier) per trace, facet, and map. */
export async function listPublicTopicAssignments(
  params: ResultListParams & { status?: string },
) {
  const { facets, resultScope, window, readerInput } = await prepareResultList(
    params,
    ASSIGNMENT_COLUMNS,
  );
  if (!readerInput) return { window, data: [], meta: resultMeta() };
  const result = await listCurrentTopicAssignments({
    projectId: readerInput.projectId,
    window: readerInput.window,
    facetIds: readerInput.facetIds,
    conditions: readerInput.conditions,
    orderBy: readerInput.orderBy,
    limit: readerInput.limit,
    cursor: readerInput.cursor,
    publishedRunIds: readerInput.publishedRunIds,
  });
  const names = await topicNamesForAssignments(params.projectId, result.rows);
  return {
    window,
    data: result.rows.map((row) => {
      // Rows come only from the matched maps' runs.
      const mapInfo = resultScope.mapInfoByRunId.get(row.runId ?? "")!;
      return {
        traceId: row.traceId,
        timestamp: row.timestamp,
        facetId: row.facetId,
        facetName: facets.get(row.facetId)?.name ?? "",
        facetVersion: row.facetVersion,
        ...mapInfo,
        clusteringRunId: row.runId,
        status: row.status,
        topic:
          row.topicId && row.topicVersionId
            ? {
                stableId: row.topicId,
                versionId: row.topicVersionId,
                name: names.get(row.topicVersionId) ?? "Unavailable topic",
              }
            : null,
        createdAt: row.createdAt,
      };
    }),
    meta: resultMeta(result.next, result.rows.length, params.limit),
  };
}

/**
 * Resolves a topic of a matched map's current serving run; retired topics are
 * not found. When no map filter is passed, searches live maps first and falls
 * back to snapshots so any valid `topicStableId` resolves cleanly.
 */
export async function getPublicTopic(params: {
  projectId: string;
  topicStableId: string;
  fromTimestamp?: Date;
  toTimestamp?: Date;
  mapId?: string;
  mapName?: string;
  mapKind?: TopicMapKind;
}) {
  const explicitFilter = mergeTopLevelFilters(undefined, [
    eqStringOptions("mapId", params.mapId),
    eqStringOptions("mapName", params.mapName),
    eqStringOptions("mapKind", params.mapKind),
  ]);
  const primary = await loadPublicTopics({
    projectId: params.projectId,
    fromTimestamp: params.fromTimestamp,
    toTimestamp: params.toTimestamp,
    filter: explicitFilter,
    topicStableId: params.topicStableId,
  });
  for (const entry of primary.entries) {
    const current = entry.current.find(
      ({ stableId }) => stableId === params.topicStableId,
    );
    if (current) {
      return { ...current, inCurrentMap: true, window: entry.summary.window };
    }
  }
  if (explicitFilter.length === 0) {
    // A snapshot's topics are created by its own run, so the topic names its snapshot.
    const snapshotMapIds = (
      await getTopicRunRows(
        params.projectId,
        await getTopicCreatorRunIds(params.projectId, params.topicStableId),
      )
    ).flatMap(({ status, batchActionId }) =>
      status === "completed" && batchActionId
        ? [toSnapshotMapId(batchActionId)]
        : [],
    );
    if (snapshotMapIds.length === 0)
      throw new LangfuseNotFoundError("Topic not found.");
    const snapshots = await loadPublicTopics({
      projectId: params.projectId,
      fromTimestamp: params.fromTimestamp,
      toTimestamp: params.toTimestamp,
      topicStableId: params.topicStableId,
      filter: [
        {
          type: "stringOptions",
          column: "mapId",
          operator: "any of",
          value: snapshotMapIds,
        },
      ],
    });
    for (const entry of snapshots.entries) {
      const current = entry.current.find(
        ({ stableId }) => stableId === params.topicStableId,
      );
      if (current) {
        return { ...current, inCurrentMap: true, window: entry.summary.window };
      }
    }
  }
  throw new LangfuseNotFoundError("Topic not found.");
}
