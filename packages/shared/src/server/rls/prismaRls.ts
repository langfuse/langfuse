// PROTOTYPE (hybrid RLS research spike): not for merge.

import { Prisma } from "@prisma/client";

import { activeRlsParams, type RlsParams, type RlsRowGrant } from "./rlsParams";

// Postgres models that carry a policy dimension, and the column holding it.
const scopedModels: Record<string, RlsModelColumns> = {
  TraceSession: { environment: "environment" },
};
const filteredOperations = new Set([
  "findMany",
  "findFirst",
  "findFirstOrThrow",
  "findUnique",
  "findUniqueOrThrow",
  "count",
  "aggregate",
  "groupBy",
  "update",
  "updateMany",
  "updateManyAndReturn",
  "delete",
  "deleteMany",
]);
const scopedTables = new Set(["trace_sessions"]);
const rawTablePattern =
  /\b(?:from|into|update|join)\s+"?([a-z_][a-z0-9_]*)"?/gi;
const checkedOperations = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
  "upsert",
]);

/** prismaRlsExtension ANDs the active RLS scope into top-level operations on the scoped models. */
export const prismaRlsExtension = Prisma.defineExtension({
  name: "langfuse-rls",
  query: {
    $allModels: {
      $allOperations({ model, operation, args, query }) {
        const columns = scopedModels[model];
        const params = activeRlsParams();
        if (!columns || !params || params.kind === "system") return query(args);
        return query(scopeArgs(operation, args, columns, params));
      },
    },
    $queryRaw: ({ args, query }) => query(assertRawUnscoped(args)),
    $executeRaw: ({ args, query }) => query(assertRawUnscoped(args)),
    $queryRawUnsafe: ({ args, query }) => query(assertRawUnscoped(args)),
    $executeRawUnsafe: ({ args, query }) => query(assertRawUnscoped(args)),
  },
});

/** RlsWriteViolation is thrown for a create whose data falls outside the scope. */
export class RlsWriteViolation extends Error {}

/** RlsRawSqlViolation is thrown for raw SQL on a scoped table inside a scoped request. */
export class RlsRawSqlViolation extends Error {}

/** assertRawUnscoped fails closed on raw SQL that names a scoped table while a scoped request is active. */
function assertRawUnscoped<T>(args: T): T {
  const params = activeRlsParams();
  if (!params || params.kind === "system") return args;
  const table = scopedTableIn(rawSqlText(args));
  if (table) throw new RlsRawSqlViolation(`raw SQL on scoped table "${table}"`);
  return args;
}

function scopedTableIn(sql: string): string | undefined {
  for (const match of sql.matchAll(rawTablePattern)) {
    if (scopedTables.has(match[1].toLowerCase())) return match[1];
  }
  return undefined;
}

/** rawSqlText is the template text of a raw call: tagged template, Prisma.sql or Unsafe string. */
function rawSqlText(args: unknown): string {
  const first: any = Array.isArray(args) ? args[0] : args;
  if (typeof first === "string") return first;
  if (Array.isArray(first)) return first.join("?");
  if (Array.isArray(first?.strings)) return first.strings.join("?");
  return "";
}

function scopeArgs(
  operation: string,
  args: any,
  columns: RlsModelColumns,
  params: ScopedParams,
): any {
  if (filteredOperations.has(operation)) {
    const where = args?.where ?? {};
    return {
      ...args,
      where: {
        ...where,
        AND: [...[where.AND ?? []].flat(), scopeWhere(columns, params)],
      },
    };
  }
  if (checkedOperations.has(operation))
    assertCreateInScope(args, columns, params);
  return args;
}

/** scopeWhere ORs one condition per grant; no grants matches nothing. */
function scopeWhere(columns: RlsModelColumns, params: ScopedParams): object {
  return { OR: params.grants.map((grant) => grantWhere(columns, grant)) };
}

function grantWhere(columns: RlsModelColumns, grant: RlsRowGrant): object {
  return {
    AND: [
      dimensionWhere(columns.environment, grant.envs, (values) => ({
        in: values,
      })),
      dimensionWhere(columns.teams, grant.teams, (values) => ({
        hasSome: values,
      })),
    ],
  };
}

/** dimensionWhere admits unrestricted grants, else matches the column, or denies when the model lacks it. */
function dimensionWhere(
  column: string | undefined,
  values: string[] | undefined,
  match: (values: string[]) => object,
): object {
  if (values === undefined) return {};
  if (!column) return { id: { in: [] } };
  return { [column]: match(values) };
}

/** assertCreateInScope rejects created rows whose environment no grant admits. */
function assertCreateInScope(
  args: any,
  columns: RlsModelColumns,
  params: ScopedParams,
): void {
  const rows = [args?.data ?? args?.create].flat().filter(Boolean);
  for (const row of rows) {
    const env = (columns.environment && row[columns.environment]) ?? "default";
    if (
      !params.grants.some(
        (grant) => grant.envs === undefined || grant.envs.includes(env),
      )
    ) {
      throw new RlsWriteViolation(
        `environment "${env}" is outside the RLS scope`,
      );
    }
  }
}

/** RlsModelColumns names the columns of a model that hold each policy dimension. */
type RlsModelColumns = { environment?: string; teams?: string };

/** ScopedParams is the non-system branch of RlsParams. */
type ScopedParams = Extract<RlsParams, { kind: "scoped" }>;
