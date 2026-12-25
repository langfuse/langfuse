// PROTOTYPE (hybrid RLS research spike): not for merge.

import { activeRlsParams, type RlsParams } from "./rlsParams";

// SQL_ is the only custom-setting prefix the stock ClickHouse config registers.
const scopeSetting = "SQL_LF_RLS_scope";
const scopeType =
  "Tuple(projects Array(String), grants Array(Tuple(envs Array(String), all_envs Bool, teams Array(String), all_teams Bool)))";
const scopeExpression = `JSONExtract(getSetting('${scopeSetting}'), '${scopeType}')`;
const grantsExpression = `tupleElement(${scopeExpression}, 'grants')`;
// Grants are unrolled into fixed slots: an arrayExists lambda runs per row and was 2.3x slower.
export const maxClickhouseRlsGrants = 8;

// Dimensions each ClickHouse table carries; a restricted dimension a table lacks denies its rows.
const tableDimensions: Record<string, RlsTableDimensions> = {
  traces: { environment: true, teams: true },
  observations: { environment: true, teams: true },
  scores: { environment: true, teams: true },
  events_core: { environment: true, teams: true },
  events_full: { environment: true, teams: true },
  observations_batch_staging: { environment: true, teams: false },
  topic_assignments: { environment: true, teams: false },
  topic_facet_summaries: { environment: true, teams: false },
  topic_assignments_by_trace: { environment: false, teams: false },
  topics: { environment: false, teams: false },
  dataset_run_items_rmt: { environment: false, teams: false },
  audit_logs: { environment: false, teams: false },
  blob_storage_file_log: { environment: false, teams: false },
};

/** activeClickhouseRlsSettings is the scope setting for the active RLS scope, or none outside one. */
export function activeClickhouseRlsSettings(): Record<string, string> {
  const params = activeRlsParams();
  if (!params) return {};
  return toClickhouseRlsSettings(params);
}

/** toClickhouseRlsSettings encodes a scope as the one setting the row policies read. */
export function toClickhouseRlsSettings(
  params: RlsParams,
): Record<string, string> {
  if (params.kind === "system") return {};
  if (params.grants.length > maxClickhouseRlsGrants) {
    throw new Error(
      `more than ${maxClickhouseRlsGrants} grants for one project`,
    );
  }
  const grants = params.grants.map((grant) => [
    grant.envs ?? [],
    grant.envs === undefined,
    grant.teams ?? [],
    grant.teams === undefined,
  ]);
  return {
    [scopeSetting]: JSON.stringify({ projects: params.projects, grants }),
  };
}

/** clickhouseRowPolicyStatements is the DDL for one row policy per scoped table, granted to `user`. */
export function clickhouseRowPolicyStatements(
  user: string,
  database = "default",
): string[] {
  return Object.entries(tableDimensions).flatMap(([table, dimensions]) => [
    `DROP ROW POLICY IF EXISTS lf_rls ON ${database}.${table}`,
    `CREATE ROW POLICY lf_rls ON ${database}.${table} USING ${policyCondition(dimensions)} TO ${user}`,
  ]);
}

/** policyCondition gates on project, then admits a row when any grant slot matches it. */
function policyCondition(dimensions: RlsTableDimensions): string {
  const slots = Array.from({ length: maxClickhouseRlsGrants }, (_, i) =>
    grantSlotCondition(dimensions, i + 1),
  );
  return `has(tupleElement(${scopeExpression}, 'projects'), project_id) AND length(${grantsExpression}) <= ${maxClickhouseRlsGrants} AND (${slots.join(" OR ")})`;
}

/** grantSlotCondition matches grant n; it folds to false when the scope has fewer grants. */
function grantSlotCondition(dimensions: RlsTableDimensions, n: number): string {
  const grant = `arrayElement(${grantsExpression}, ${n})`;
  const field = (name: string) => `tupleElement(${grant}, '${name}')`;
  const envMatch = dimensionMatch(
    dimensions.environment,
    field("all_envs"),
    `has(${field("envs")}, environment)`,
  );
  const teamMatch = dimensionMatch(
    dimensions.teams,
    field("all_teams"),
    `hasAny(teams, ${field("teams")})`,
  );
  return `(length(${grantsExpression}) >= ${n} AND ${envMatch} AND ${teamMatch})`;
}

/** dimensionMatch admits unrestricted grants, else matches the column, or denies when the table lacks it. */
function dimensionMatch(
  hasColumn: boolean,
  unrestricted: string,
  match: string,
): string {
  if (!hasColumn) return `(${unrestricted})`;
  return `(${unrestricted} OR ${match})`;
}

/** RlsTableDimensions says which policy dimensions a table has a column for. */
type RlsTableDimensions = { environment: boolean; teams: boolean };
