// PROTOTYPE (RLS research spike): not for merge.

import { Prisma } from "@prisma/client";

import { type RowScope, type RowScopeDisjunct } from "../query-ast/rowScope";

const models = new Map(
  Prisma.dmmf.datamodel.models.map((model) => [model.name, model]),
);
const readOperations = new Set([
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
const createOperations = new Set([
  "create",
  "createMany",
  "createManyAndReturn",
]);

/** rowScopeExtension scopes every model operation of a Prisma client to one project and row scope. */
export function rowScopeExtension(projectId: string, scope: RowScope) {
  return Prisma.defineExtension({
    name: "rls-prototype",
    query: {
      $allModels: {
        $allOperations({ model, operation, args, query }) {
          return query(scopeArgs(model, operation, args, projectId, scope));
        },
      },
    },
  });
}

/** RowScopeViolation is thrown for a write whose data falls outside the scope. */
export class RowScopeViolation extends Error {}

function scopeArgs(
  model: string,
  operation: string,
  args: any,
  projectId: string,
  scope: RowScope,
): any {
  if (createOperations.has(operation)) {
    if (!isScoped(model)) return args;
    assertDataInScope(model, args.data, projectId, scope);
    return args;
  }
  if (operation === "upsert" && isScoped(model)) {
    assertDataInScope(model, args.create, projectId, scope);
    return {
      ...args,
      where: andWhere(args.where, scopeWhere(model, projectId, scope)),
    };
  }
  if (!readOperations.has(operation)) return args;
  return scopeReadArgs(model, args ?? {}, projectId, scope);
}

/** scopeReadArgs scopes the top-level where, relation filters inside it, and nested include/select/_count. */
function scopeReadArgs(
  model: string,
  args: any,
  projectId: string,
  scope: RowScope,
): any {
  const scoped = { ...args };
  const where = scopeRelationFilters(model, args.where, projectId, scope);
  scoped.where = where;
  if (isScoped(model))
    scoped.where = andWhere(where, scopeWhere(model, projectId, scope));
  if (args.include)
    scoped.include = scopeSelection(model, args.include, projectId, scope);
  if (args.select)
    scoped.select = scopeSelection(model, args.select, projectId, scope);
  return scoped;
}

/** scopeSelection adds the scope to every list relation an include/select reads, `_count` included. */
function scopeSelection(
  model: string,
  selection: any,
  projectId: string,
  scope: RowScope,
): any {
  const scoped: any = {};
  for (const [field, value] of Object.entries(selection)) {
    scoped[field] = scopeSelectionField(model, field, value, projectId, scope);
  }
  return scoped;
}

function scopeSelectionField(
  model: string,
  field: string,
  value: any,
  projectId: string,
  scope: RowScope,
): any {
  if (field === "_count" && typeof value === "object" && value.select) {
    return { select: scopeSelection(model, value.select, projectId, scope) };
  }
  const relation = relationField(model, field);
  if (!relation || !isScoped(relation.type)) return value;
  if (!relation.isList) return value; // to-one: Prisma has no `where` here
  const nested = value === true ? {} : value;
  return {
    ...nested,
    where: andWhere(nested.where, scopeWhere(relation.type, projectId, scope)),
    ...(nested.include && {
      include: scopeSelection(relation.type, nested.include, projectId, scope),
    }),
    ...(nested.select && {
      select: scopeSelection(relation.type, nested.select, projectId, scope),
    }),
  };
}

/** scopeRelationFilters rewrites `some`/`none`/`every` so hidden related rows neither match nor block. */
function scopeRelationFilters(
  model: string,
  where: any,
  projectId: string,
  scope: RowScope,
): any {
  if (!where || typeof where !== "object") return where;
  const scoped: any = {};
  for (const [field, value] of Object.entries(where)) {
    scoped[field] = scopeFilterField(model, field, value, projectId, scope);
  }
  return scoped;
}

function scopeFilterField(
  model: string,
  field: string,
  value: any,
  projectId: string,
  scope: RowScope,
): any {
  if (field === "AND" || field === "OR" || field === "NOT") {
    const list = Array.isArray(value) ? value : [value];
    return list.map((w) => scopeRelationFilters(model, w, projectId, scope));
  }
  const relation = relationField(model, field);
  if (!relation || !isScoped(relation.type) || typeof value !== "object")
    return value;
  const target = scopeWhere(relation.type, projectId, scope);
  const inner = (w: any) =>
    scopeRelationFilters(relation.type, w, projectId, scope);
  const scoped: any = {};
  for (const [op, filter] of Object.entries(value)) {
    if (op === "some" || op === "none" || op === "is")
      scoped[op] = andWhere(inner(filter), target);
    else if (op === "every")
      scoped[op] = { OR: [inner(filter), { NOT: target }] };
    else if (op === "isNot")
      scoped[op] = { OR: [inner(filter), { NOT: target }] };
    else scoped[op] = filter;
  }
  return scoped;
}

/** scopeWhere is the Prisma where a model's rows must match. */
function scopeWhere(model: string, projectId: string, scope: RowScope): any {
  const project = { projectId };
  if (scope.kind === "all") return project;
  if (scope.kind === "none")
    return { AND: [project, { projectId: { in: [] } }] };
  const disjuncts = scope.disjuncts
    .map((d) => disjunctWhere(model, d))
    .filter((w) => w !== undefined);
  if (disjuncts.some((w) => Object.keys(w).length === 0)) return project;
  if (disjuncts.length === 0)
    return { AND: [project, { projectId: { in: [] } }] };
  return { AND: [project, { OR: disjuncts }] };
}

/** disjunctWhere is undefined when the model lacks a field the disjunct restricts (fail closed). */
function disjunctWhere(model: string, disjunct: RowScopeDisjunct): any {
  const where: any = {};
  if (disjunct.environment) {
    if (!hasField(model, "environment")) return undefined;
    where.environment = { in: [...disjunct.environment] };
  }
  if (disjunct.team) {
    if (!hasField(model, "tags")) return undefined;
    where.tags = { hasSome: disjunct.team.map((team) => `team:${team}`) };
  }
  return where;
}

function assertDataInScope(
  model: string,
  data: any,
  projectId: string,
  scope: RowScope,
): void {
  for (const row of Array.isArray(data) ? data : [data]) {
    if (!rowInScope(model, row, projectId, scope)) {
      throw new RowScopeViolation(
        `${model} write outside the caller's row scope`,
      );
    }
  }
}

function rowInScope(
  model: string,
  row: any,
  projectId: string,
  scope: RowScope,
): boolean {
  const rowProject = row.projectId ?? row.project?.connect?.id;
  if (rowProject !== projectId) return false;
  if (scope.kind === "all") return true;
  if (scope.kind === "none") return false;
  return scope.disjuncts.some((d) => disjunctMatchesRow(model, d, row));
}

function disjunctMatchesRow(
  model: string,
  disjunct: RowScopeDisjunct,
  row: any,
): boolean {
  if (disjunct.environment) {
    if (!hasField(model, "environment")) return false;
    if (!disjunct.environment.includes(row.environment ?? "default"))
      return false;
  }
  if (disjunct.team) {
    if (!hasField(model, "tags")) return false;
    const tags: string[] = row.tags ?? [];
    if (!disjunct.team.some((team) => tags.includes(`team:${team}`)))
      return false;
  }
  return true;
}

/** andWhere keeps the caller's unique fields at the top level, as WhereUniqueInput requires. */
function andWhere(where: any, scope: any): any {
  if (!where) return scope;
  const existing = where.AND === undefined ? [] : [where.AND].flat();
  return { ...where, AND: [...existing, scope] };
}

function isScoped(model: string): boolean {
  return hasField(model, "projectId");
}

function hasField(model: string, field: string): boolean {
  return models.get(model)?.fields.some((f) => f.name === field) ?? false;
}

function relationField(model: string, field: string) {
  return models
    .get(model)
    ?.fields.find((f) => f.name === field && f.kind === "object");
}
