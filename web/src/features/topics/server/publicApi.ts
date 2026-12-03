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
  TOPIC_ASSIGNMENT_STATUSES,
  TOPIC_SUMMARY_STATES,
  type TopicAssignmentRow,
  type TopicResultCondition,
  type TopicResultCursor,
  type TopicResultSummaryScope,
  type TopicResultWindowScope,
} from "@langfuse/shared/src/server";
import {
  TOPICS_MAX_TIME_RANGE_MS,
  type TopicAnalysisConfig,
  type TopicDefinition,
  type TopicExecutionSummary,
  type TopicFacet,
  type TopicRule,
  type TopicRun,
  type TopicTimeRange,
} from "@langfuse/shared/topics";
import {
  getCurrentTopicMapRows,
  getTopicRule,
  getTopicRunRows,
  getTopicRuns,
  getTopicTraceUnitTimeRange,
  listTopicAnalysisExecutions,
  listTopicFacets,
  listTopicRules,
  readTopicExecutionSummary,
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
const SNAPSHOT_MAP_PREFIX = "snap_";
// Cap distinct per-map time windows on duplicate-named result queries so ClickHouse
// candidate selection stays bounded; callers with more can pass `mapId` or timestamps.
const MAX_DISTINCT_MAP_WINDOWS = 5;

const toLiveMapId = (ruleId: string) => `${LIVE_MAP_PREFIX}${ruleId}`;
const toSnapshotMapId = (executionId: string) =>
  `${SNAPSHOT_MAP_PREFIX}${executionId}`;

export function parseTopicMapId(
  mapId: string,
): { kind: TopicMapKind; rawId: string } | null {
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

type AnalysisExecution = TopicExecutionSummary & {
  input: Extract<TopicExecutionSummary["input"], { operation: "update" }> & {
    analysis: TopicAnalysisConfig;
  };
};

const isAnalysisExecution = (
  execution: TopicExecutionSummary,
): execution is AnalysisExecution =>
  execution.input.operation === "update" && Boolean(execution.input.analysis);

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

/**
 * A facet is active when a live map uses it, or always without any live maps
 * (legacy manual runs).
 */
async function loadRuleScope(projectId: string) {
  const rules = await listTopicRules(projectId);
  const ruleIdsFor = (facetId: string) =>
    rules.filter((rule) => rule.facetIds.includes(facetId)).map(({ id }) => id);
  return {
    rules,
    ruleIdsFor,
    isActive: (facetId: string) =>
      rules.length === 0 || ruleIdsFor(facetId).length > 0,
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

async function hydrateTopicMaps(params: {
  projectId: string;
  rules: TopicRule[];
  executions: AnalysisExecution[];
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
    ).map((run) => [run.id, run]),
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
        topicCount: run?.topicVersionIds.length ?? 0,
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
          clusteringRunId: progress?.runId ?? null,
          outcome: progress?.outcome ?? null,
          completedAt: run?.finishedAt ?? null,
          topicCount: run?.topicVersionIds.length ?? 0,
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
> & { rule?: TopicRule; execution?: AnalysisExecution };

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
  const [rules, executions] = await Promise.all([
    params.kind === "snapshot"
      ? Promise.resolve([])
      : listTopicRules(params.projectId),
    params.kind === "live"
      ? Promise.resolve([])
      : listTopicAnalysisExecutions(params.projectId),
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
    ...executions.filter(isAnalysisExecution).map((execution) => ({
      id: toSnapshotMapId(execution.id),
      kind: "snapshot" as const,
      name: execution.input.analysis.label,
      enabled: null,
      status: execution.status,
      execution,
    })),
  ];
  // Every filter column is on the map itself, so only the page is hydrated.
  const page = paginate(
    applyFilter(sources, filter, mapColumns),
    params.page,
    params.limit,
  );
  return {
    ...page,
    data: await hydrateTopicMaps({
      projectId: params.projectId,
      rules: page.data.flatMap(({ rule }) => (rule ? [rule] : [])),
      executions: page.data.flatMap(({ execution }) =>
        execution ? [execution] : [],
      ),
    }),
  };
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
  const execution = await readTopicExecutionSummary(
    params.projectId,
    parsed.rawId,
  );
  if (!execution || !isAnalysisExecution(execution))
    throw new LangfuseNotFoundError("Topic map not found.");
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
  const facet = (await loadPublicFacets(params.projectId)).find(
    ({ id }) => id === params.facetId,
  );
  if (!facet) throw new LangfuseNotFoundError("Facet not found.");
  return facet;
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
      execution: AnalysisExecution;
    };

const MAP_FILTER_COLUMNS = new Set(["mapId", "mapKind", "mapName"]);

const mapTargetColumns: FilterColumns<ResolvedMapTarget> = {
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
      condition.value.every((id) => id.startsWith(LIVE_MAP_PREFIX))
    ) {
      return false;
    }
  }
  return true;
}

async function resolveMapTargets(params: {
  projectId: string;
  rules: TopicRule[];
  filter: FilterState;
}): Promise<{
  explicit: boolean;
  targets: ResolvedMapTarget[];
}> {
  const mapFilter = params.filter.filter((condition) =>
    MAP_FILTER_COLUMNS.has(condition.column),
  );
  const explicit = mapFilter.length > 0;
  const liveTargets: ResolvedMapTarget[] = params.rules.map((rule) => ({
    mapId: toLiveMapId(rule.id),
    mapKind: "live",
    mapName: rule.name,
    rawId: rule.id,
    rule,
  }));
  if (!explicit) {
    return { explicit: false, targets: liveTargets };
  }
  // Named snapshots load by id: the listing holds only the newest 200.
  let namedSnapshotIds: string[] | undefined;
  for (const condition of mapFilter)
    if (
      condition.column === "mapId" &&
      condition.type === "stringOptions" &&
      condition.operator === "any of"
    )
      namedSnapshotIds = condition.value.flatMap((id) => {
        const parsed = parseTopicMapId(id);
        return parsed?.kind === "snapshot" ? [parsed.rawId] : [];
      });
  const snapshotTargets: ResolvedMapTarget[] = shouldLoadSnapshots(mapFilter)
    ? (await listTopicAnalysisExecutions(params.projectId, namedSnapshotIds))
        .filter(isAnalysisExecution)
        .map((execution) => ({
          mapId: toSnapshotMapId(execution.id),
          mapKind: "snapshot",
          mapName: execution.input.analysis.label,
          rawId: execution.id,
          execution,
        }))
    : [];
  const allTargets = [...liveTargets, ...snapshotTargets];
  return {
    explicit: true,
    targets: applyFilter(allTargets, mapFilter, mapTargetColumns),
  };
}

type TopicFacetEntryMeta = {
  facet: { id: string; name: string; version: number };
  mapId: string | null;
  mapKind: TopicMapKind | null;
  mapName: string | null;
  rawId: string | null;
  window: TopicTimeRange;
  isDefaultSnapshotWindow: boolean;
  runId: string | null;
  snapshotProgress: TopicExecutionSummary["facets"][number] | null;
};

const facetSummaryColumns: FilterColumns<{
  facet: { id: string; name: string };
  mapId: string | null;
  mapKind: TopicMapKind | null;
  mapName: string | null;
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

async function loadPublicTopics(params: {
  projectId: string;
  fromTimestamp?: Date;
  toTimestamp?: Date;
  filter: FilterState;
  /** Counts only the entries whose run holds this topic, without status counts. */
  topicStableId?: string;
}) {
  const [facets, scope] = await Promise.all([
    listTopicFacets(params.projectId),
    loadRuleScope(params.projectId),
  ]);
  const facetById = new Map(facets.map((facet) => [facet.id, facet]));
  const { explicit, targets } = await resolveMapTargets({
    projectId: params.projectId,
    rules: scope.rules,
    filter: params.filter,
  });

  const facetOnlyFilter = params.filter.filter(
    ({ column }) => column === "facetId" || column === "facetName",
  );

  // Collect candidate (map, facet) entries to read.
  let entries: TopicFacetEntryMeta[] = [];
  const liveTargets = targets.filter(
    (target): target is Extract<ResolvedMapTarget, { mapKind: "live" }> =>
      target.mapKind === "live",
  );
  const snapshotTargets = targets.filter(
    (target): target is Extract<ResolvedMapTarget, { mapKind: "snapshot" }> =>
      target.mapKind === "snapshot",
  );

  const liveWindow =
    liveTargets.length > 0 || (!explicit && scope.rules.length === 0)
      ? resolveWindow(params.fromTimestamp, params.toTimestamp)
      : null;
  // The cap applies to the caller's range; a single bound only clips snapshots.
  const requestedWindow =
    params.fromTimestamp && params.toTimestamp
      ? resolveWindow(params.fromTimestamp, params.toTimestamp)
      : null;

  if (!explicit && scope.rules.length === 0) {
    // Legacy 0-rule project: preserve existing fallback using active facets and
    // their current serving runs.
    const matchedFacets = applyFilter(
      facets
        .filter(({ id }) => scope.isActive(id))
        .map((facet) => ({
          facet: { id: facet.id, name: facet.name },
          mapId: null,
          mapKind: null,
          mapName: null,
        })),
      facetOnlyFilter,
      facetSummaryColumns,
    );
    const facetIds = matchedFacets.map(({ facet }) => facet.id);
    const currentRows = await getCurrentTopicMapRows(
      params.projectId,
      facetIds,
    );
    const runByFacet = new Map(
      currentRows.map(({ run }) => [run.facetId, run.id]),
    );
    for (const { facet } of matchedFacets) {
      const fullFacet = facetById.get(facet.id);
      entries.push({
        facet: {
          id: facet.id,
          name: facet.name,
          version: fullFacet?.versions[0]?.version ?? 0,
        },
        mapId: null,
        mapKind: null,
        mapName: null,
        rawId: null,
        window: liveWindow!,
        isDefaultSnapshotWindow: false,
        runId: runByFacet.get(facet.id) ?? null,
        snapshotProgress: null,
      });
    }
  } else {
    if (liveTargets.length > 0) {
      const candidateLiveFacetIds = [
        ...new Set(liveTargets.flatMap((target) => target.rule.facetIds)),
      ];
      const currentRows = await getCurrentTopicMapRows(
        params.projectId,
        candidateLiveFacetIds,
      );
      const runByRuleAndFacet = new Map<string, string>();
      for (const row of currentRows) {
        if (row.ruleId) {
          runByRuleAndFacet.set(`${row.ruleId}:${row.run.facetId}`, row.run.id);
        }
      }
      for (const target of liveTargets) {
        const targetFacets = target.rule.facetIds
          .map((id) => facetById.get(id))
          .filter((f): f is TopicFacet => Boolean(f))
          .map((facet) => ({
            facet: { id: facet.id, name: facet.name },
            mapId: target.mapId,
            mapKind: target.mapKind,
            mapName: target.mapName,
          }));
        for (const matched of applyFilter(
          targetFacets,
          facetOnlyFilter,
          facetSummaryColumns,
        )) {
          const fullFacet = facetById.get(matched.facet.id)!;
          entries.push({
            facet: {
              id: fullFacet.id,
              name: fullFacet.name,
              version: fullFacet.versions[0]?.version ?? 0,
            },
            mapId: target.mapId,
            mapKind: target.mapKind,
            mapName: target.mapName,
            rawId: target.rawId,
            window: liveWindow!,
            isDefaultSnapshotWindow: false,
            runId:
              runByRuleAndFacet.get(`${target.rawId}:${fullFacet.id}`) ?? null,
            snapshotProgress: null,
          });
        }
      }
    }

    for (const target of snapshotTargets) {
      const snapshotWindow = target.execution.input.timeRange;
      const isDefaultSnapshotWindow =
        !params.fromTimestamp && !params.toTimestamp;
      const effectiveWindow = {
        from: new Date(
          Math.max(
            snapshotWindow.from.getTime(),
            params.fromTimestamp?.getTime() ?? 0,
          ),
        ),
        to: new Date(
          Math.min(
            snapshotWindow.to.getTime(),
            params.toTimestamp?.getTime() ?? Infinity,
          ),
        ),
      };
      if (effectiveWindow.from >= effectiveWindow.to) continue;
      const progressByFacet = new Map(
        target.execution.facets.map((f) => [f.facetId, f]),
      );
      const targetFacets = target.execution.input.facets.map(
        ({ facetId, version }) => {
          const fullFacet = facetById.get(facetId);
          return {
            facet: {
              id: facetId,
              name: fullFacet?.name ?? facetId,
            },
            version,
            mapId: target.mapId,
            mapKind: target.mapKind,
            mapName: target.mapName,
          };
        },
      );
      for (const matched of applyFilter(
        targetFacets,
        facetOnlyFilter,
        facetSummaryColumns,
      )) {
        const progress = progressByFacet.get(matched.facet.id) ?? null;
        entries.push({
          facet: {
            id: matched.facet.id,
            name: matched.facet.name,
            version: matched.version,
          },
          mapId: target.mapId,
          mapKind: target.mapKind,
          mapName: target.mapName,
          rawId: target.rawId,
          window: effectiveWindow,
          isDefaultSnapshotWindow,
          runId: progress?.runId ?? null,
          snapshotProgress: progress,
        });
      }
    }
  }

  // Hydrate all serving runs in one call.
  const runIds = [
    ...new Set(entries.flatMap(({ runId }) => (runId ? [runId] : []))),
  ];
  const runsById = new Map<string, TopicRun>(
    (runIds.length > 0 ? await getTopicRuns(params.projectId, runIds) : []).map(
      (run) => [run.id, run],
    ),
  );

  const { topicStableId } = params;
  if (topicStableId)
    entries = entries.filter((entry) =>
      runsById
        .get(entry.runId ?? "")
        ?.topics.some(({ topicId }) => topicId === topicStableId),
    );

  // A snapshot run's assignments all lie inside its own window, so one read over
  // the windows' bounds counts every snapshot exactly; live maps share one window.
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
  const entriesByWindow = new Map<
    string,
    { window: TopicTimeRange; indices: number[] }
  >();
  entries.forEach((entry, index) => {
    const window =
      entry.mapKind === "snapshot" ? snapshotBounds! : entry.window;
    const key = windowKey(window);
    const group = entriesByWindow.get(key) ?? { window, indices: [] };
    group.indices.push(index);
    entriesByWindow.set(key, group);
  });

  const countsByEntryIndex = new Map<
    number,
    Awaited<ReturnType<typeof getTopicResultCounts>>[number]
  >();

  await Promise.all(
    [...entriesByWindow.values()].map(async ({ window, indices }) => {
      const requestEntries = indices.map((index) => {
        const entry = entries[index];
        const run = entry.runId ? (runsById.get(entry.runId) ?? null) : null;
        return {
          facetId: entry.facet.id,
          version: run?.facetVersion ?? entry.facet.version ?? null,
          runId: entry.runId,
          ...(entry.mapKind === "live" ? { ruleId: entry.rawId } : {}),
          ...(entry.mapKind === "snapshot" || topicStableId
            ? { skipSummaryCounts: true }
            : {}),
        };
      });
      const results = await getTopicResultCounts({
        projectId: params.projectId,
        window,
        facets: requestEntries,
      });
      indices.forEach((entryIndex, i) => {
        countsByEntryIndex.set(entryIndex, results[i]);
      });
    }),
  );

  const builtEntries = entries.map((entry, index) => {
    const run = entry.runId ? (runsById.get(entry.runId) ?? null) : null;
    const chCounts = countsByEntryIndex.get(index);
    const ref = {
      id: entry.facet.id,
      name: entry.facet.name,
      version: run?.facetVersion ?? entry.facet.version,
    };
    const counts =
      entry.mapKind === "snapshot"
        ? {
            assigned: chCounts?.assigned ?? 0,
            outlier: chCounts?.outliers ?? 0,
            awaitingMap: 0,
            notApplicable: entry.isDefaultSnapshotWindow
              ? (entry.snapshotProgress?.counts.nonApplicable ?? 0)
              : 0,
            insufficientInput: entry.isDefaultSnapshotWindow
              ? (entry.snapshotProgress?.counts.insufficientInput ?? 0)
              : 0,
            emptyInput: 0,
            inputTooLarge: 0,
          }
        : {
            assigned: chCounts?.assigned ?? 0,
            outlier: chCounts?.outliers ?? 0,
            awaitingMap: chCounts?.awaiting ?? 0,
            notApplicable: chCounts?.notApplicable ?? 0,
            insufficientInput: chCounts?.insufficientInput ?? 0,
            emptyInput: chCounts?.emptyInput ?? 0,
            inputTooLarge: chCounts?.inputTooLarge ?? 0,
          };

    const topicCounts = new Map(
      (chCounts?.topics ?? []).map((topic) => [topic.topicId, topic.count]),
    );
    const current = (run?.topics ?? []).map((topic) => ({
      stableId: topic.topicId,
      versionId: topic.topicVersionId,
      name: topic.name,
      description: topic.description,
      facet: ref,
      mapId: entry.mapId,
      mapKind: entry.mapKind,
      mapName: entry.mapName,
      clusteringRunId: run!.id,
      traceCount: topicCounts.get(topic.topicId) ?? 0,
    }));

    return {
      summary: {
        facet: ref,
        mapId: entry.mapId,
        mapKind: entry.mapKind,
        mapName: entry.mapName,
        clusteringRunId: run?.id ?? null,
        window: entry.window,
        counts,
      },
      current,
    };
  });

  // Top-level window is shared when all entries use the same range, or null when mixed.
  const entryWindows = new Set(entries.map(({ window }) => windowKey(window)));
  let topLevelWindow: TopicTimeRange | null;
  if (entryWindows.size === 1) {
    topLevelWindow = entries[0].window;
  } else if (entryWindows.size > 1) {
    topLevelWindow = null;
  } else if (liveWindow ?? requestedWindow) {
    topLevelWindow = liveWindow ?? requestedWindow;
  } else if (params.fromTimestamp || params.toTimestamp) {
    topLevelWindow = null;
  } else if (targets.length === 1 && targets[0].mapKind === "snapshot") {
    topLevelWindow = targets[0].execution.input.timeRange;
  } else {
    topLevelWindow = resolveWindow();
  }

  return { window: topLevelWindow, entries: builtEntries };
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
  mapId: string | null;
  mapKind: TopicMapKind | null;
  mapName: string | null;
};

type ResolvedResultScope = {
  explicit: boolean;
  targets: ResolvedMapTarget[];
  /** All facet IDs belonging to the matched maps (or active facets for legacy 0-rule projects). */
  candidateFacetIds: string[];
  /** Serving run IDs across the matched maps, restricted to selected facets. */
  runIdsByFacet: Map<string, string[]>;
  /** Metadata for enriching assignment rows by their clusteringRunId. */
  mapInfoByRunId: Map<string, RunMapInfo>;
  /** Per-target serving run IDs (used to build per-window scopes when windows differ). */
  runsByTargetKey: Map<string, string[]>;
  /** True when the project has no live rules and no explicit map filter was passed. */
  legacyNoRules: boolean;
};

async function resolveResultScope(params: {
  projectId: string;
  facets: TopicFacet[];
  scope: RuleScope;
  filter: FilterState;
}): Promise<ResolvedResultScope> {
  const { explicit, targets } = await resolveMapTargets({
    projectId: params.projectId,
    rules: params.scope.rules,
    filter: params.filter,
  });

  const runIdsByFacet = new Map<string, string[]>();
  const mapInfoByRunId = new Map<string, RunMapInfo>();
  const runsByTargetKey = new Map<string, string[]>();

  const recordRun = (
    facetId: string,
    runId: string,
    info: RunMapInfo,
    targetKey?: string,
  ) => {
    const existing = runIdsByFacet.get(facetId) ?? [];
    if (!existing.includes(runId)) existing.push(runId);
    runIdsByFacet.set(facetId, existing);
    mapInfoByRunId.set(runId, info);
    if (targetKey) {
      const targetRuns = runsByTargetKey.get(targetKey) ?? [];
      if (!targetRuns.includes(runId)) targetRuns.push(runId);
      runsByTargetKey.set(targetKey, targetRuns);
    }
  };

  if (!explicit && params.scope.rules.length === 0) {
    const activeFacetIds = params.facets
      .filter(({ id }) => params.scope.isActive(id))
      .map(({ id }) => id);
    const currentRows = await getCurrentTopicMapRows(
      params.projectId,
      activeFacetIds,
    );
    for (const row of currentRows) {
      recordRun(row.run.facetId, row.run.id, {
        mapId: null,
        mapKind: null,
        mapName: null,
      });
    }
    return {
      explicit: false,
      targets: [],
      candidateFacetIds: activeFacetIds,
      runIdsByFacet,
      mapInfoByRunId,
      runsByTargetKey,
      legacyNoRules: true,
    };
  }

  const facetIdSet = new Set<string>();
  const liveTargets = targets.filter(
    (target): target is Extract<ResolvedMapTarget, { mapKind: "live" }> =>
      target.mapKind === "live",
  );
  const snapshotTargets = targets.filter(
    (target): target is Extract<ResolvedMapTarget, { mapKind: "snapshot" }> =>
      target.mapKind === "snapshot",
  );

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
      recordRun(
        row.run.facetId,
        row.run.id,
        {
          mapId: target.mapId,
          mapKind: target.mapKind,
          mapName: target.mapName,
        },
        target.mapId,
      );
    }
  }

  for (const target of snapshotTargets) {
    for (const facet of target.execution.input.facets) {
      facetIdSet.add(facet.facetId);
    }
    for (const progress of target.execution.facets) {
      if (!progress.runId) continue;
      recordRun(
        progress.facetId,
        progress.runId,
        {
          mapId: target.mapId,
          mapKind: target.mapKind,
          mapName: target.mapName,
        },
        target.mapId,
      );
    }
  }

  return {
    explicit,
    targets,
    candidateFacetIds: [...facetIdSet],
    runIdsByFacet,
    mapInfoByRunId,
    runsByTargetKey,
    legacyNoRules: false,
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
 * Resolves the effective window (or per-window scopes when duplicate-named
 * maps span distinct fixed windows).
 * - Explicit `fromTimestamp`/`toTimestamp`: single window (max 30d).
 * - `traceId` lookup without timestamps: trace's own source time within 93d.
 * - Matched maps with 1 shared window (e.g. live maps or 1 snapshot): single window.
 * - Matched maps with 2..5 distinct windows: `windowScopes` + `window: null`.
 * - Matched maps with >5 distinct windows: 400 `ambiguous_map_name`.
 */
async function resolveResultWindows(params: {
  projectId: string;
  plan: Plan | null;
  fromTimestamp?: Date;
  toTimestamp?: Date;
  filter: FilterState;
  resultScope: ResolvedResultScope;
  selectedFacetIds: string[];
}): Promise<{
  window: TopicTimeRange | null;
  queryWindow: TopicTimeRange;
  windowScopes?: TopicResultWindowScope[];
  publishedRunIds: string[];
  summaryScope?: TopicResultSummaryScope;
  empty?: boolean;
}> {
  const selectedFacetSet = new Set(params.selectedFacetIds);
  const filterRunsToFacets = (runIds: string[]) => {
    const allowed = new Set(
      params.selectedFacetIds.flatMap(
        (facetId) => params.resultScope.runIdsByFacet.get(facetId) ?? [],
      ),
    );
    return runIds.filter((id) => allowed.has(id));
  };
  const allPublishedRunIds = [
    ...new Set(
      params.selectedFacetIds.flatMap(
        (facetId) => params.resultScope.runIdsByFacet.get(facetId) ?? [],
      ),
    ),
  ];

  const liveRuleIds = params.resultScope.targets
    .filter(
      (target): target is Extract<ResolvedMapTarget, { mapKind: "live" }> =>
        target.mapKind === "live",
    )
    .map((target) => target.rawId);
  const snapshotExecutionIds = params.resultScope.targets
    .filter(
      (target): target is Extract<ResolvedMapTarget, { mapKind: "snapshot" }> =>
        target.mapKind === "snapshot",
    )
    .map((target) => target.rawId);

  // Scope even a single live map: snapshots also write summaries of its facets.
  const needsSummaryScope =
    params.resultScope.explicit || !params.resultScope.legacyNoRules;
  const summaryScope: TopicResultSummaryScope | undefined = needsSummaryScope
    ? {
        ruleIds: liveRuleIds,
        executionIds: snapshotExecutionIds,
      }
    : undefined;

  // Explicit timestamps or traceId lookup always uses one resolved window.
  const traceIds = params.filter.find(
    (condition) =>
      condition.column === "traceId" &&
      condition.type === "stringOptions" &&
      condition.operator === "any of",
  )?.value;
  const hasTraceIdLookup =
    !params.fromTimestamp &&
    !params.toTimestamp &&
    Array.isArray(traceIds) &&
    traceIds.length > 0;

  if (params.fromTimestamp || params.toTimestamp) {
    const requested = resolveWindow(
      params.fromTimestamp,
      params.toTimestamp,
      MAX_WINDOW_MS,
    );
    const clamped = clampWindowToPlan(requested, params.plan);
    return {
      window: clamped,
      queryWindow: clamped,
      publishedRunIds: allPublishedRunIds,
      summaryScope,
      empty: clamped.from >= clamped.to,
    };
  }

  const defaultLiveWindow = clampWindowToPlan(
    resolveWindow(undefined, undefined, MAX_WINDOW_MS),
    params.plan,
  );

  if (hasTraceIdLookup) {
    const floor93d = clampWindowToPlan(
      {
        from: new Date(
          defaultLiveWindow.to.getTime() - TOPICS_MAX_TIME_RANGE_MS,
        ),
        to: defaultLiveWindow.to,
      },
      params.plan,
    );
    const traceRange = await getTopicTraceUnitTimeRange(
      params.projectId,
      traceIds.map(String),
      floor93d,
    );
    const resolved = traceRange ?? defaultLiveWindow;
    return {
      window: resolved,
      queryWindow: resolved,
      publishedRunIds: allPublishedRunIds,
      summaryScope,
      empty: resolved.from >= resolved.to,
    };
  }

  if (params.resultScope.targets.length === 0) {
    return {
      window: defaultLiveWindow,
      queryWindow: defaultLiveWindow,
      publishedRunIds: allPublishedRunIds,
      summaryScope,
      empty: defaultLiveWindow.from >= defaultLiveWindow.to,
    };
  }

  // Group matched maps by their effective default window.
  const groups = new Map<
    string,
    {
      window: TopicTimeRange;
      runIds: Set<string>;
      ruleIds: Set<string>;
      executionIds: Set<string>;
    }
  >();

  for (const target of params.resultScope.targets) {
    const hasRelevantFacet =
      target.mapKind === "live"
        ? target.rule.facetIds.some((id) => selectedFacetSet.has(id))
        : target.execution.input.facets.some(({ facetId }) =>
            selectedFacetSet.has(facetId),
          );
    if (!hasRelevantFacet) continue;
    const targetWindow =
      target.mapKind === "live"
        ? defaultLiveWindow
        : clampWindowToPlan(target.execution.input.timeRange, params.plan);
    const key = windowKey(targetWindow);
    const group = groups.get(key) ?? {
      window: targetWindow,
      runIds: new Set<string>(),
      ruleIds: new Set<string>(),
      executionIds: new Set<string>(),
    };
    const targetRuns = filterRunsToFacets(
      params.resultScope.runsByTargetKey.get(target.mapId) ?? [],
    );
    for (const runId of targetRuns) group.runIds.add(runId);
    if (target.mapKind === "live") group.ruleIds.add(target.rawId);
    else group.executionIds.add(target.rawId);
    groups.set(key, group);
  }

  if (groups.size > MAX_DISTINCT_MAP_WINDOWS) {
    throw createStructuredPublicApiError({
      httpCode: 400,
      code: "invalid_query",
      message: `Matched maps span ${groups.size} distinct time windows (max ${MAX_DISTINCT_MAP_WINDOWS}). Narrow the query with mapId or explicit fromTimestamp/toTimestamp.`,
      details: {
        column: "mapName",
        allowedValues: params.resultScope.targets.map((target) => target.mapId),
      },
    });
  }

  const validGroups = [...groups.values()].filter(
    (group) => group.window.from < group.window.to,
  );
  if (validGroups.length === 0) {
    return {
      window: defaultLiveWindow,
      queryWindow: defaultLiveWindow,
      publishedRunIds: allPublishedRunIds,
      summaryScope,
      empty: true,
    };
  }

  if (validGroups.length === 1) {
    const only = validGroups[0];
    return {
      window: only.window,
      queryWindow: only.window,
      publishedRunIds: allPublishedRunIds,
      summaryScope,
    };
  }

  const boundingWindow: TopicTimeRange = {
    from: new Date(
      Math.min(...validGroups.map((group) => group.window.from.getTime())),
    ),
    to: new Date(
      Math.max(...validGroups.map((group) => group.window.to.getTime())),
    ),
  };

  return {
    window: null,
    queryWindow: boundingWindow,
    windowScopes: validGroups.map((group) => ({
      window: group.window,
      runIds: [...group.runIds],
      ruleIds: [...group.ruleIds],
      executionIds: [...group.executionIds],
    })),
    publishedRunIds: allPublishedRunIds,
    summaryScope,
  };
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

  if (!query) {
    const fallbackWindow =
      params.fromTimestamp || params.toTimestamp
        ? clampWindowToPlan(
            resolveWindow(
              params.fromTimestamp,
              params.toTimestamp,
              MAX_WINDOW_MS,
            ),
            params.plan,
          )
        : clampWindowToPlan(
            resolveWindow(undefined, undefined, MAX_WINDOW_MS),
            params.plan,
          );
    return {
      facets: new Map(facets.map((facet) => [facet.id, facet])),
      resultScope,
      window: fallbackWindow as TopicTimeRange | null,
      readerInput: null,
    };
  }

  const resolvedWindows = await resolveResultWindows({
    projectId: params.projectId,
    plan: params.plan,
    fromTimestamp: params.fromTimestamp,
    toTimestamp: params.toTimestamp,
    filter: combinedFilter,
    resultScope,
    selectedFacetIds: query.facetIds,
  });

  return {
    facets: new Map(facets.map((facet) => [facet.id, facet])),
    resultScope,
    window: resolvedWindows.window,
    readerInput: resolvedWindows.empty
      ? null
      : {
          projectId: params.projectId,
          window: resolvedWindows.queryWindow,
          facetIds: query.facetIds,
          conditions: query.conditions,
          orderBy: params.orderBy,
          limit: params.limit,
          cursor: params.cursor,
          publishedRunIds: resolvedWindows.publishedRunIds,
          summaryScope: resolvedWindows.summaryScope,
          windowScopes: resolvedWindows.windowScopes,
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
    windowScopes: readerInput.windowScopes,
  });
  const names = await topicNamesForAssignments(params.projectId, result.rows);
  return {
    window,
    data: result.rows.map((row) => {
      const mapInfo = row.runId
        ? resultScope.mapInfoByRunId.get(row.runId)
        : undefined;
      return {
        traceId: row.traceId,
        timestamp: row.timestamp,
        facetId: row.facetId,
        facetName: facets.get(row.facetId)?.name ?? "",
        facetVersion: row.facetVersion,
        mapId: mapInfo?.mapId ?? null,
        mapKind: mapInfo?.mapKind ?? null,
        mapName: mapInfo?.mapName ?? null,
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
    const snapshots = await loadPublicTopics({
      projectId: params.projectId,
      fromTimestamp: params.fromTimestamp,
      toTimestamp: params.toTimestamp,
      topicStableId: params.topicStableId,
      filter: [
        {
          type: "stringOptions",
          column: "mapKind",
          operator: "any of",
          value: ["snapshot"],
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
