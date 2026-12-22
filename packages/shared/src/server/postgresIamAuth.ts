import { readFileSync } from "fs";
import { availableParallelism } from "os";
import { isAbsolute } from "path";
import { Signer } from "@aws-sdk/rds-signer";
import { PrismaPg } from "@prisma/adapter-pg";
import { Client, type ClientConfig, type PoolConfig } from "pg";
import { logger } from "./logger";
import { withPostgresApplicationName } from "./postgresApplicationName";

/**
 * Counts physical cores in the content of /proc/cpuinfo: the cores of each
 * socket, without hyperthreads. 0 when it does not list them, as on ARM.
 */
export const parsePhysicalCores = (cpuinfo: string): number => {
  const coresBySocket = new Map<string, number>();
  for (const cpu of cpuinfo.split(/\n\s*\n/)) {
    const socket = /^physical id\s*:\s*(\d+)/m.exec(cpu)?.[1];
    const cores = /^cpu cores\s*:\s*(\d+)/m.exec(cpu)?.[1];
    if (socket && cores) coresBySocket.set(socket, Number(cores));
  }
  return [...coresBySocket.values()].reduce((sum, cores) => sum + cores, 0);
};

// Node only reports logical CPUs. Prisma's engine reads physical cores from
// the same file and falls back to logical CPUs too.
const physicalCores = (): number => {
  try {
    const cores = parsePhysicalCores(readFileSync("/proc/cpuinfo", "utf8"));
    if (cores > 0) return cores;
  } catch {
    // Not Linux.
  }
  return availableParallelism();
};

// Prisma's own defaults, kept so that switching the auth mode does not change
// pool sizing or how long a query waits for a free connection.
const defaultConnectionLimit = () => physicalCores() * 2 + 1;
const DEFAULT_CONNECT_TIMEOUT_SECONDS = 5;
const DEFAULT_POOL_TIMEOUT_SECONDS = 10;
const DEFAULT_MAX_IDLE_CONNECTION_LIFETIME_SECONDS = 300;

// Node fires a timer after 1ms when its delay exceeds 32 bits of milliseconds.
const MAX_TIMER_SECONDS = Math.floor((2 ** 31 - 1) / 1000);

// Any other parameter is rejected at startup, so that a setting that works in
// password mode is never dropped silently.
const SUPPORTED_PARAMS = new Set([
  "application_name",
  "connect_timeout",
  "connection_limit",
  "max_connection_lifetime",
  "max_idle_connection_lifetime",
  "options",
  "pool_timeout",
  "schema",
  "socket_timeout",
  "sslaccept",
  "sslcert",
  "sslmode",
  // Both tune the prepared statement cache of Prisma's engine. The adapter
  // does not use named prepared statements, so there is nothing to configure.
  "pgbouncer",
  "statement_cache_size",
]);

const intParam = (
  params: URLSearchParams,
  name: string,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
): number | undefined => {
  const raw = params.get(name);
  if (raw === null) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `DATABASE_URL parameter ${name} must be an integer from ${min} to ${max}, got "${raw}"`,
    );
  }
  return value;
};

const secondsParam = (params: URLSearchParams, name: string) =>
  intParam(params, name, 0, MAX_TIMER_SECONDS);

// A token is only valid for the region of its database, which RDS endpoints
// name.
const regionFromRdsHost = (host: string): string | undefined =>
  /\.([a-z0-9-]+)\.rds\.amazonaws\.com$/.exec(host)?.[1] ??
  /\.rds\.([a-z0-9-]+)\.amazonaws\.com\.cn$/.exec(host)?.[1];

type IamConnectionConfig = {
  host: string;
  port: number;
  user: string;
  region?: string;
  connectTimeoutMillis: number;
  poolConfig: Omit<PoolConfig, "password">;
  schema?: string;
};

/**
 * Reads the connection settings for `DATABASE_AUTH_MODE=aws-iam` from a
 * Prisma-style DATABASE_URL; see SUPPORTED_PARAMS. `sslcert` is an absolute
 * path to the CA bundle, e.g. the RDS global bundle, and is also read for
 * migrations. TLS with certificate verification is always on.
 */
export const parseIamConnectionConfig = (
  databaseUrl: string,
): IamConnectionConfig => {
  const url = new URL(withPostgresApplicationName(databaseUrl) ?? "");
  if (url.password) {
    throw new Error(
      "DATABASE_URL must not contain a password when DATABASE_AUTH_MODE=aws-iam",
    );
  }
  const user = decodeURIComponent(url.username);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!url.hostname || !user || !database) {
    throw new Error(
      "DATABASE_URL must name a host, a user and a database when DATABASE_AUTH_MODE=aws-iam",
    );
  }

  const params = url.searchParams;
  const unsupported = [...params.keys()].filter(
    (name) => !SUPPORTED_PARAMS.has(name),
  );
  if (unsupported.length > 0) {
    throw new Error(
      `DATABASE_URL has parameters that DATABASE_AUTH_MODE=aws-iam does not support: ${unsupported.join(", ")}`,
    );
  }
  if (params.get("sslaccept") === "accept_invalid_certs") {
    throw new Error(
      "DATABASE_AUTH_MODE=aws-iam requires certificate verification; remove sslaccept=accept_invalid_certs",
    );
  }
  if (params.get("sslmode") === "disable") {
    throw new Error(
      "DATABASE_AUTH_MODE=aws-iam requires TLS; remove sslmode=disable from DATABASE_URL",
    );
  }
  const caFile = params.get("sslcert");
  if (caFile !== null && !isAbsolute(caFile)) {
    throw new Error(
      `DATABASE_URL parameter sslcert must be an absolute path, got "${caFile}"`,
    );
  }

  const host = url.hostname.replace(/^\[(.*)\]$/, "$1");
  const schema = params.get("schema") ?? undefined;
  const port = url.port ? Number(url.port) : 5432;
  const poolTimeoutSeconds =
    secondsParam(params, "pool_timeout") ?? DEFAULT_POOL_TIMEOUT_SECONDS;
  const maxIdleSeconds =
    secondsParam(params, "max_idle_connection_lifetime") ??
    DEFAULT_MAX_IDLE_CONNECTION_LIFETIME_SECONDS;
  const connectTimeoutSeconds =
    secondsParam(params, "connect_timeout") ?? DEFAULT_CONNECT_TIMEOUT_SECONDS;
  return {
    host,
    port,
    user,
    region: regionFromRdsHost(host),
    schema,
    connectTimeoutMillis: connectTimeoutSeconds * 1000,
    poolConfig: {
      host,
      port,
      user,
      database,
      max: intParam(params, "connection_limit", 1) ?? defaultConnectionLimit(),
      // Limits the whole wait for a connection, including opening a new one; 0
      // waits without limit, as Prisma's pool_timeout=0 does.
      connectionTimeoutMillis: poolTimeoutSeconds * 1000,
      // pg closes idle clients after 10s by default; keep them as long as
      // Prisma's pool does, so quiet periods do not force new logins. 0 keeps
      // them open, as Prisma's max_idle_connection_lifetime=0 does.
      idleTimeoutMillis: maxIdleSeconds * 1000,
      // 0 disables both limits, as in Prisma, where they are off by default.
      maxLifetimeSeconds: secondsParam(params, "max_connection_lifetime") ?? 0,
      query_timeout: (secondsParam(params, "socket_timeout") ?? 0) * 1000,
      application_name: params.get("application_name") ?? undefined,
      options: params.get("options") ?? undefined,
      ssl: {
        rejectUnauthorized: true,
        ...(caFile !== null ? { ca: readFileSync(caFile, "utf8") } : {}),
      },
    },
  };
};

// The parts of pg's Client that the pool client overrides. @types/pg leaves out
// getStartupConf, which returns the parameters of the startup packet.
type OverridableClient = Omit<Client, "query"> & {
  query(...args: unknown[]): unknown;
  getStartupConf(): Record<string, string>;
};
const OverridableClient = Client as unknown as new (
  config?: ClientConfig,
) => OverridableClient;

/**
 * Creates the client class of the IAM pool, which differs from pg's in four
 * ways:
 *
 * - Logins have their own timeout. pg hands its pool timeout to the client as
 *   the login timeout too; a login to an unreachable host must fail after
 *   connect_timeout even when pool_timeout is longer or off.
 * - A query timeout closes the connection. pg only stops waiting, so a
 *   transaction would return to the pool still open, and later writes on that
 *   connection would report success without ever being committed.
 * - Sessions run in UTC. The adapter reads and writes timestamptz values
 *   without their offset.
 * - `schema` sets search_path, as Prisma's engine does, so raw queries with
 *   unqualified table names resolve in that schema.
 *
 * The last two are startup parameters of their own, because RDS Proxy refuses
 * connections that carry `options`. They take precedence over `options`.
 */
export const createPoolClientClass = ({
  connectionTimeoutMillis,
  schema,
}: {
  connectionTimeoutMillis: number;
  schema?: string;
}) => {
  class PoolClient extends OverridableClient {
    constructor(config?: ClientConfig) {
      super({
        ...config,
        // The pool makes the password non-enumerable, so the spread skips it.
        password: config?.password,
        connectionTimeoutMillis,
      });
    }

    getStartupConf() {
      return {
        ...super.getStartupConf(),
        TimeZone: "UTC",
        ...(schema !== undefined
          ? { search_path: `"${schema.replace(/"/g, '""')}"` }
          : {}),
      };
    }

    // Only transactions use the promise form. For the callback form, pg's pool
    // closes the connection itself on any error.
    query(...args: unknown[]) {
      const result = super.query(...args);
      if (result instanceof Promise) {
        result.catch((error: unknown) => {
          if (error instanceof Error && error.message === "Query read timeout")
            this.end();
        });
      }
      return result;
    }
  }
  return PoolClient as unknown as typeof Client;
};

/**
 * Creates a Prisma driver adapter whose pool signs a fresh RDS IAM
 * authentication token for every new connection. Tokens are valid for 15
 * minutes, but RDS checks them only at login, so open connections outlive
 * them. Credentials come from the AWS SDK default chain, and so does the
 * region when the host is not an RDS endpoint.
 */
export const createIamAuthPrismaAdapter = (databaseUrl: string): PrismaPg => {
  const { host, port, user, region, poolConfig, schema, connectTimeoutMillis } =
    parseIamConnectionConfig(databaseUrl);
  const signer = new Signer({ hostname: host, port, username: user, region });

  return new PrismaPg(
    {
      ...poolConfig,
      Client: createPoolClientClass({
        connectionTimeoutMillis: connectTimeoutMillis,
        schema,
      }),
      password: () => signer.getAuthToken(),
    },
    {
      schema,
      onPoolError: (error) =>
        logger.warn(`Postgres idle connection error: ${error.message}`),
    },
  );
};
