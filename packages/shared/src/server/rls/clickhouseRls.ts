// PROTOTYPE (hybrid RLS research spike): not for merge.

import { activeRlsParams, type RlsParams } from "./rlsParams";

const unrestricted = "*";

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

/** activeClickhouseRlsSettings is the `LF_RLS_*` settings for the active RLS scope, or none outside one. */
export function activeClickhouseRlsSettings(): Record<string, string> {
  const params = activeRlsParams();
  if (!params) return {};
  return toClickhouseRlsSettings(params);
}

/** toClickhouseRlsSettings encodes a scope as the settings the row policies read. */
export function toClickhouseRlsSettings(
  params: RlsParams,
): Record<string, string> {
  if (params.kind === "system") return {};
  return {
    LF_RLS_projects: JSON.stringify(params.projects),
    LF_RLS_envs: encodeList(params.envs),
    LF_RLS_teams: encodeList(params.teams),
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

function encodeList(list: string[] | "*"): string {
  if (list === unrestricted) return unrestricted;
  return JSON.stringify(list);
}

function policyCondition(dimensions: RlsTableDimensions): string {
  return [
    `has(${settingArray("LF_RLS_projects")}, project_id)`,
    dimensionCondition(
      "LF_RLS_envs",
      dimensions.environment,
      (values) => `has(${values}, environment)`,
    ),
    dimensionCondition(
      "LF_RLS_teams",
      dimensions.teams,
      (values) => `hasAny(teams, ${values})`,
    ),
  ].join(" AND ");
}

/** dimensionCondition admits every row when unrestricted, else matches the column, or denies if the table lacks it. */
function dimensionCondition(
  setting: string,
  hasColumn: boolean,
  match: (values: string) => string,
): string {
  const isUnrestricted = `getSetting('${setting}') = '${unrestricted}'`;
  if (!hasColumn) return `(${isUnrestricted})`;
  return `(${isUnrestricted} OR ${match(settingArray(setting))})`;
}

function settingArray(setting: string): string {
  return `JSONExtract(getSetting('${setting}'), 'Array(String)')`;
}

/** RlsTableDimensions says which policy dimensions a table has a column for. */
type RlsTableDimensions = { environment: boolean; teams: boolean };
