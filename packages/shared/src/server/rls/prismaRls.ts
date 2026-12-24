// PROTOTYPE (hybrid RLS research spike): not for merge.

import { Prisma } from "@prisma/client";

import { activeRlsParams, type RlsParams } from "./rlsParams";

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
  },
});

/** RlsWriteViolation is thrown for a create whose data falls outside the scope. */
export class RlsWriteViolation extends Error {}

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

function scopeWhere(columns: RlsModelColumns, params: ScopedParams): object {
  const conditions: object[] = [];
  if (params.envs !== "*" && columns.environment) {
    conditions.push({ [columns.environment]: { in: params.envs } });
  }
  if (params.teams !== "*" && columns.teams) {
    conditions.push({ [columns.teams]: { hasSome: params.teams } });
  }
  if (params.teams !== "*" && !columns.teams)
    conditions.push({ id: { in: [] } }); // table lacks teams: deny
  return { AND: conditions };
}

function assertCreateInScope(
  args: any,
  columns: RlsModelColumns,
  params: ScopedParams,
): void {
  const rows = [args?.data ?? args?.create].flat().filter(Boolean);
  for (const row of rows) {
    const env = columns.environment && row[columns.environment];
    if (params.envs !== "*" && !params.envs.includes(env ?? "default")) {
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
