/* eslint-disable no-nested-ternary */
/* eslint-disable @repo/no-exotic-operators */
/** service/helpers.ts contains the mapping + calculate helpers consumed
 * by MonitorService. Exported so that colocated unit tests can exercise them,
 * but intentionally not re-exported from the service barrel — internal
 * implementation detail of the service. */
import { createHash } from "node:crypto";
import {
  type Monitor as PrismaMonitor,
  MonitorView as PrismaMonitorView,
  MonitorSeverity as PrismaMonitorSeverity,
  Prisma,
} from "@prisma/client";

import { coerceLegacyEmptyMetadataFilters } from "../../../interfaces/filters";
import { DAY, HOUR, MINUTE, WEEK } from "../helpers";
import {
  type Monitor,
  type MonitorFilters,
  type MonitorSeverity,
  type MonitorStatus,
  type MonitorView,
  MonitorSchema,
  MonitorStatusSchema,
  windowFromMs,
  windowToMs,
} from "../types";

import {
  MonitorNotFoundError,
  type ListMonitorFilter,
  type ListMonitors,
  type MonitorListOrderBy,
} from "./types";

/** nullableOrderColumns is the list of sortable columns that are nullable. */
const nullableOrderColumns: ReadonlySet<MonitorListOrderBy> = new Set([
  "severityChangedAt",
  "alertedAt",
]);

/** toPrismaOrderBy builds the Prisma orderBy clause for MonitorService.list. */
export const toPrismaOrderBy = (
  orderBy: ListMonitors["orderBy"],
): Prisma.MonitorOrderByWithRelationInput[] => {
  if (!orderBy) return [{ severity: "desc" }, { id: "asc" }];
  const sort = orderBy.order.toLowerCase() as Prisma.SortOrder;
  const isNullable = nullableOrderColumns.has(orderBy.column);
  return [
    {
      [orderBy.column]: isNullable ? { sort, nulls: "last" } : sort,
    },
    { id: "asc" },
  ];
};

/** toPrismaWhere builds the Prisma where clause for a project-scoped ListMonitorFilter. */
export const toPrismaWhere = (
  projectId: string,
  filter: ListMonitorFilter | undefined,
  evaluatorMonitorIds?: string[],
): Prisma.MonitorWhereInput => {
  const and: Prisma.MonitorWhereInput[] = [];
  for (const f of filter ?? []) {
    if (f.column === "evaluatorId") {
      and.push(
        f.operator === "any of"
          ? { id: { in: evaluatorMonitorIds ?? [] } }
          : { id: { notIn: evaluatorMonitorIds ?? [] } },
      );
      continue;
    }
    if (f.type === "stringOptions") {
      and.push(
        f.operator === "any of"
          ? { [f.column]: { in: f.value } }
          : { NOT: { [f.column]: { in: f.value } } },
      );
      continue;
    }
    if (f.value.length === 0) continue;
    and.push(
      f.operator === "any of"
        ? { [f.column]: { hasSome: f.value } }
        : f.operator === "all of"
          ? { [f.column]: { hasEvery: f.value } }
          : { NOT: { [f.column]: { hasSome: f.value } } },
    );
  }
  return { projectId, AND: and };
};

/**
 * canonicalizeFilter normalizes a single filter for canonical comparison.
 * For the set-semantics filter variants (`stringOptions` / `categoryOptions` /
 * `arrayOptions`, all of which use `any of` / `none of` / `all of` over a
 * `string[]` value) element order is semantically irrelevant, so the value
 * array is sorted. Otherwise the filter is returned unchanged.
 *
 * Without this, `["prod","staging"]` and `["staging","prod"]` would produce
 * different `schedulerBatchId` values for logically-identical filters,
 * fragmenting the worker batching optimization the helper exists to enable.
 */
const canonicalizeFilter = (
  f: MonitorFilters[number],
): MonitorFilters[number] => {
  if (
    f.type === "stringOptions" ||
    f.type === "categoryOptions" ||
    f.type === "arrayOptions"
  ) {
    return { ...f, value: [...f.value].sort() };
  }
  return f;
};

/**
 * sortFiltersCanonically returns a new array of filters in canonical order:
 * each filter's value is normalized first (set-semantics value arrays are
 * sorted), then filters are sorted by `column` → `operator` → `key` (when
 * present on `stringObject`/`numberObject`/`categoryOptions`/`positionInTrace`
 * variants) → `JSON.stringify(value)`. Same logical filter set → same
 * canonical sequence, regardless of input order.
 */
export const sortFiltersCanonically = (
  filters: MonitorFilters,
): MonitorFilters =>
  filters.map(canonicalizeFilter).sort((a, b) => {
    if (a.column !== b.column) return a.column < b.column ? -1 : 1;
    if (a.operator !== b.operator) return a.operator < b.operator ? -1 : 1;
    const aKey = "key" in a ? String(a.key) : "";
    const bKey = "key" in b ? String(b.key) : "";
    if (aKey !== bKey) return aKey < bKey ? -1 : 1;
    const av = JSON.stringify(a.value);
    const bv = JSON.stringify(b.value);
    if (av !== bv) return av < bv ? -1 : 1;
    return 0;
  });

/**
 * calculateCadence derives a Monitor's scheduler cadence from its evaluation
 * window.
 */
export const calculateCadence = (windowMillis: bigint): bigint => {
  if (windowMillis >= WEEK) return 48n * HOUR;
  if (windowMillis >= DAY) return 30n * MINUTE;
  return MINUTE; // default cadence
};

/**
 * calculateSchedulerBatchId fingerprints the query shape that the scheduler
 * groups by: (projectId, view, canonicalized filters, windowMs). Output fits
 * Postgres BIGINT (nonneg i63).
 */
export const calculateSchedulerBatchId = (params: {
  projectId: string;
  view: MonitorView;
  filters: MonitorFilters;
  windowMs: bigint;
}): bigint => {
  const canonical = sortFiltersCanonically(params.filters);
  const input = [
    params.projectId,
    params.view,
    JSON.stringify(canonical),
    params.windowMs.toString(),
  ].join("\x1f");
  const digest = createHash("sha256").update(input).digest();
  return digest.readBigUInt64BE(0) & ((1n << 63n) - 1n);
};

/** viewToPrisma converts the MonitorView api enum to the Prisma MonitorView enum. */
export const viewToPrisma = (view: MonitorView): PrismaMonitorView => {
  switch (view) {
    case "observations":
      return PrismaMonitorView.OBSERVATIONS;
    case "scores-numeric":
      return PrismaMonitorView.SCORES_NUMERIC;
    case "scores-boolean":
      return PrismaMonitorView.SCORES_BOOLEAN;
    case "scores-categorical":
      return PrismaMonitorView.SCORES_CATEGORICAL;
    case "billable-units":
      return PrismaMonitorView.BILLABLE_UNITS;
  }
};

/** viewFromPrisma converts the Prisma MonitorView enum to the MonitorView api enum. */
export const viewFromPrisma = (view: PrismaMonitorView): MonitorView => {
  switch (view) {
    case PrismaMonitorView.OBSERVATIONS:
      return "observations";
    case PrismaMonitorView.SCORES_NUMERIC:
      return "scores-numeric";
    case PrismaMonitorView.SCORES_BOOLEAN:
      return "scores-boolean";
    case PrismaMonitorView.SCORES_CATEGORICAL:
      return "scores-categorical";
    case PrismaMonitorView.BILLABLE_UNITS:
      return "billable-units";
  }
};

export { windowToMs, windowFromMs };

/** monitorFromPrisma converts a Prisma monitor row to the domain Monitor. */
export const monitorFromPrisma = (monitor: PrismaMonitor): Monitor =>
  MonitorSchema.parse({
    ...monitor,
    // Persisted filters may use the legacy metadata `contains ""` key-presence
    // idiom that the value guard now rejects; coerce it to `is set` on read.
    filters: coerceLegacyEmptyMetadataFilters(monitor.filters),
    view: viewFromPrisma(monitor.view),
    window: windowFromMs(monitor.windowMs),
    alertThreshold: monitor.alertThreshold.toNumber(),
    warningThreshold: monitor.warningThreshold?.toNumber() ?? null,
  });

/** decimalToPrisma converts a nullable JS number to a Prisma.Decimal, preserving null. */
export const decimalToPrisma = (n: number | null): Prisma.Decimal | null =>
  n == null ? null : new Prisma.Decimal(n);

/** updateStatusAndSeverity returns the status write and its derived severity transition. */
export const updateStatusAndSeverity = (
  current: MonitorStatus,
  next: MonitorStatus | undefined,
): {
  status?: MonitorStatus;
  severity?: MonitorSeverity;
  severityChangedAt?: Date;
  nextRunAt?: null;
  lastPublishedAt?: null;
  lastCompletedAt?: null;
  lastClaimedAt?: null;
  alertedAt?: null;
  alertedSeverity?: null;
} => {
  if (!next) return {};
  const fromActive = current === MonitorStatusSchema.enum.ACTIVE;
  const toActive = next === MonitorStatusSchema.enum.ACTIVE;
  const toPaused = fromActive && !toActive;
  if (toPaused)
    return {
      status: next,
      severity: PrismaMonitorSeverity.PAUSED,
      severityChangedAt: new Date(),
    };
  if (!fromActive && toActive)
    return {
      status: next,
      severity: PrismaMonitorSeverity.UNKNOWN,
      severityChangedAt: new Date(),
      nextRunAt: null,
      lastPublishedAt: null,
      lastCompletedAt: null,
      lastClaimedAt: null,
      alertedAt: null,
      alertedSeverity: null,
    };
  // No Severity Change (eg ACTIVE -> ACTIVE, ERROR_* -> PAUSED)
  return { status: next };
};

/** updateSchedulerProperties returns the new schedulerBatchId and reset publish lifecycle stamps when the query-shape fingerprint changes; otherwise an empty object. */
export const updateSchedulerProperties = (
  current: bigint,
  next: bigint,
): {
  schedulerBatchId?: bigint;
  nextRunAt?: null;
  lastPublishedAt?: null;
  lastCompletedAt?: null;
  lastClaimedAt?: null;
} => {
  if (current === next) return {};
  return {
    schedulerBatchId: next,
    nextRunAt: null,
    lastPublishedAt: null,
    lastCompletedAt: null,
    lastClaimedAt: null, // void the complete() CAS guard for an in-flight worker on the old query shape
  };
};

/** initSeverity maps a MonitorStatus its initial severity value */
export const initSeverity = (status: MonitorStatus) => {
  if (status === MonitorStatusSchema.enum.ACTIVE) {
    return PrismaMonitorSeverity.UNKNOWN;
  }
  return PrismaMonitorSeverity.PAUSED;
};

/** errorFromPrisma converts a Prisma row-not-found error to MonitorNotFoundError. */
export const errorFromPrisma = (
  id: string,
  projectId: string,
  e: unknown,
): Error => {
  if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2025") {
    return new MonitorNotFoundError(id, projectId);
  }
  return e as Error;
};
