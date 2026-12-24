// PROTOTYPE (hybrid RLS research spike): not for merge.

import { AsyncLocalStorage } from "node:async_hooks";

// Own storage, not an OTel context key: OTel context is a no-op until the SDK starts.
const rlsParamsStorage = new AsyncLocalStorage<RlsParams>();
const dimensionPattern = /(\w+):(?:\(([^)]*)\)|(\S+))/g;
const knownDimensions = new Set(["project", "env", "team"]);

/** getRlsParams resolves the caller's grants into the row scope for the request's project. */
export function getRlsParams(ctx: RlsRequestContext): RlsParams {
  if (ctx.system) return { kind: "system" };
  const grants = grantsForProject(ctx.grants, ctx.projectId);
  if (grants.length === 0) return matchNothing(ctx.projectId);
  if (grants.some(isUnconditional)) return matchProject(ctx.projectId);
  return flatten(ctx.projectId, grants);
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

function isUnconditional(grant: RlsGrant): boolean {
  return grant.env === undefined && grant.team === undefined;
}

function matchNothing(projectId: string): RlsParams {
  return { kind: "scoped", projects: [projectId], envs: [], teams: [] };
}

function matchProject(projectId: string): RlsParams {
  return { kind: "scoped", projects: [projectId], envs: "*", teams: "*" };
}

/** flatten merges grants into one envs × teams tuple, flagging it lossy when that over-grants. */
function flatten(projectId: string, grants: RlsGrant[]): RlsParams {
  return {
    kind: "scoped",
    projects: [projectId],
    envs: union(grants.map((g) => g.env)),
    teams: union(grants.map((g) => g.team)),
    lossy: isLossy(grants),
  };
}

function union(lists: (string[] | undefined)[]): string[] | "*" {
  if (lists.some((list) => list === undefined)) return "*";
  return [...new Set(lists.flatMap((list) => list ?? []))].sort();
}

/** isLossy is true when grants differ in both env and team, so the cross product admits extra rows. */
function isLossy(grants: RlsGrant[]): boolean {
  return (
    distinctCount(grants.map((g) => listKey(g.env))) > 1 &&
    distinctCount(grants.map((g) => listKey(g.team))) > 1
  );
}

function listKey(list: string[] | undefined): string {
  if (list === undefined) return "*";
  return [...list].sort().join("\u0000");
}

function distinctCount(values: string[]): number {
  return new Set(values).size;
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

/** RlsParams is the resolved scope; "*" is unrestricted and [] matches nothing. */
export type RlsParams =
  | {
      kind: "scoped";
      projects: string[];
      envs: string[] | "*";
      teams: string[] | "*";
      lossy?: boolean;
    }
  | { kind: "system" };
