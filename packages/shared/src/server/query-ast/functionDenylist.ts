/**
 * ClickHouse functions that read another relation or server state. Never
 * callable through the query AST, even if a name is added to the allowlist in
 * `functions.ts`, which is why this list has its own code owners.
 */
export const DENIED_FUNCTIONS: ReadonlySet<string> = new Set([
  // Dictionary and join lookups read a table by name.
  "dictGet",
  "dictGetOrNull",
  "dictHas",
  "joinGet",
  // Table functions read a relation the tenancy pass cannot scope.
  "cluster",
  "clusterAllReplicas",
  "file",
  "hdfs",
  "merge",
  "mongodb",
  "mysql",
  "postgresql",
  "remote",
  "remoteSecure",
  "s3",
  "s3Cluster",
  "sqlite",
  "url",
  // Server state and load.
  "currentUser",
  "getServerPort",
  "getSetting",
  "sleep",
  "sleepEachRow",
]);
