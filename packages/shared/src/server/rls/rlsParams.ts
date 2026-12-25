// PROTOTYPE (hybrid RLS research spike): not for merge.

import { AsyncLocalStorage } from "node:async_hooks";

// Own storage, not an OTel context key: OTel context is a no-op until the SDK starts.
const rlsParamsStorage = new AsyncLocalStorage<RlsParams>();
const dimensionPattern = /(\w+):(?:\(([^)]*)\)|(\S+))/g;
const knownDimensions = new Set(["project", "env", "team"]);

/** getRlsParams resolves the caller's grants into the row scope for the request's project. */
export function getRlsParams(ctx: RlsRequestContext): RlsParams {
  if (ctx.system) return { kind: "system" };
  return {
    kind: "scoped",
    projects: [ctx.projectId],
    grants: grantsForProject(ctx.grants, ctx.projectId).map(toRowGrant),
  };
}

/** withRlsParams runs fn with params as the active RLS scope. */
export function withRlsParams<T>(
  params: RlsParams,
  fn: () => Promise<T>,
): Promise<T> {
  return rlsParamsStorage.run(params, async () => await fn()); // awaited inside so lazy Prisma promises see the scope
}

/** activeRlsParams is the RLS scope of the current async context. */
export function activeRlsParams(): RlsParams | undefined {
  return rlsParamsStorage.getStore();
}

/** parsePolicyConditions parses `project:(x, y) env:prod team:(a, b)` into a grant. */
export function parsePolicyConditions(conditions: string): RlsGrant {
  const grant: RlsGrant = {};
  for (const [, dimension, list, single] of conditions.matchAll(
    dimensionPattern,
  )) {
    if (!knownDimensions.has(dimension)) {
      throw new Error(`Unknown policy dimension "${dimension}"`);
    }
    grant[dimension as keyof RlsGrant] = splitValues(list ?? single);
  }
  return grant;
}

function grantsForProject(grants: RlsGrant[], projectId: string): RlsGrant[] {
  return grants.filter(
    (grant) => grant.project === undefined || grant.project.includes(projectId),
  );
}

function toRowGrant(grant: RlsGrant): RlsRowGrant {
  return { envs: grant.env, teams: grant.team };
}

function splitValues(list: string): string[] {
  return list
    .split(",")
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

/** RlsGrant lists allowed values per dimension; an absent dimension is unrestricted. */
export type RlsGrant = { project?: string[]; env?: string[]; team?: string[] };

/** RlsRequestContext is what the request boundary knows about the caller. */
export type RlsRequestContext =
  | { system?: false; projectId: string; grants: RlsGrant[] }
  | { system: true };

/** RlsRowGrant is one OR-ed row condition; an absent dimension is unrestricted. */
export type RlsRowGrant = { envs?: string[]; teams?: string[] };

/** RlsParams is the resolved scope; no grants matches nothing. */
export type RlsParams =
  | { kind: "scoped"; projects: string[]; grants: RlsRowGrant[] }
  | { kind: "system" };
