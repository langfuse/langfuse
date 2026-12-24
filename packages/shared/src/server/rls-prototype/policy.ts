// PROTOTYPE (RLS research spike): not for merge.

import { type RowScope, type RowScopeDisjunct } from "../query-ast/rowScope";

const dimensionPattern = /(\w+):(?:\(([^)]*)\)|(\S+))/g;
const knownDimensions = new Set(["project", "env", "team"]);

/** parsePolicyConditions parses `project:(x, y) env:prod team:(a, b)` into a grant. */
export function parsePolicyConditions(conditions: string): PolicyGrant {
  const grant: PolicyGrant = {};
  for (const match of conditions.matchAll(dimensionPattern)) {
    const [, dimension, list, single] = match;
    if (!knownDimensions.has(dimension)) {
      throw new Error(`Unknown policy dimension "${dimension}"`);
    }
    grant[dimension as keyof PolicyGrant] = splitValues(list ?? single);
  }
  return grant;
}

/** resolveRowScope is the row scope a user's grants leave inside one project. */
export function resolveRowScope(
  grants: readonly PolicyGrant[],
  projectId: string,
): RowScope {
  const disjuncts = grants
    .filter((grant) => appliesToProject(grant, projectId))
    .map(toDisjunct)
    .filter((disjunct) => !matchesNothing(disjunct));
  if (disjuncts.length === 0) return { kind: "none" };
  if (disjuncts.some(isUnconditional)) return { kind: "all" };
  return { kind: "some", disjuncts };
}

/** grantsForProject is the subset of grants a project gate admits; empty means 403. */
export function grantsForProject(
  grants: readonly PolicyGrant[],
  projectId: string,
): PolicyGrant[] {
  return grants.filter((grant) => appliesToProject(grant, projectId));
}

function splitValues(list: string): string[] {
  return list
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

function appliesToProject(grant: PolicyGrant, projectId: string): boolean {
  return grant.project === undefined || grant.project.includes(projectId);
}

function toDisjunct(grant: PolicyGrant): RowScopeDisjunct {
  const disjunct: RowScopeDisjunct = {};
  if (grant.env) disjunct.environment = grant.env;
  if (grant.team) disjunct.team = grant.team;
  return disjunct;
}

function matchesNothing(disjunct: RowScopeDisjunct): boolean {
  return disjunct.environment?.length === 0 || disjunct.team?.length === 0;
}

function isUnconditional(disjunct: RowScopeDisjunct): boolean {
  return disjunct.environment === undefined && disjunct.team === undefined;
}

/** PolicyGrant lists allowed values per dimension; an absent dimension is unrestricted. */
export type PolicyGrant = {
  project?: string[];
  env?: string[];
  team?: string[];
};
