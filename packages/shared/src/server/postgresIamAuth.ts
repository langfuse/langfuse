import { readFileSync } from "fs";
import { availableParallelism } from "os";
import { isAbsolute } from "path";
import { Signer } from "@aws-sdk/rds-signer";
import { PrismaPg } from "@prisma/adapter-pg";
import type { PoolConfig } from "pg";
import { logger } from "./logger";
import { withPostgresApplicationName } from "./postgresApplicationName";

// Prisma's own defaults, kept so that switching the auth mode does not change
// pool sizing or how long a query waits for a free connection.
const defaultConnectionLimit = () => availableParallelism() * 2 + 1;
const DEFAULT_POOL_TIMEOUT_SECONDS = 10;
const DEFAULT_MAX_IDLE_CONNECTION_LIFETIME_SECONDS = 300;

const intParam = (
  params: URLSearchParams,
  name: string,
  min: number,
): number | undefined => {
  const raw = params.get(name);
  if (raw === null) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new Error(
      `DATABASE_URL parameter ${name} must be an integer of at least ${min}, got "${raw}"`,
    );
  }
  return value;
};

// Sets search_path at login, as Prisma's engine does for `schema`, so raw
// queries with unqualified table names resolve in that schema. The value is a
// quoted identifier; libpq option syntax escapes backslashes and spaces.
const searchPathOption = (schema: string): string => {
  const identifier = `"${schema.replace(/"/g, '""')}"`;
  return `-c search_path=${identifier.replace(/[\\ ]/g, "\\$&")}`;
};

type IamConnectionConfig = {
  host: string;
  port: number;
  user: string;
  poolConfig: Omit<PoolConfig, "password">;
  schema?: string;
};

/**
 * Reads the connection settings for `DATABASE_AUTH_MODE=aws-iam` from a
 * Prisma-style DATABASE_URL. Supported parameters: `schema`,
 * `connection_limit`, `pool_timeout`, `max_idle_connection_lifetime`, `application_name`, and `sslcert` (an
 * absolute path to the CA bundle, e.g. the RDS global bundle, also read by the
 * Prisma CLI for migrations). TLS with certificate verification is always on.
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
  if (params.get("sslaccept") === "accept_invalid_certs") {
    throw new Error(
      "DATABASE_AUTH_MODE=aws-iam requires certificate verification; remove sslaccept=accept_invalid_certs",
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
    intParam(params, "pool_timeout", 0) ?? DEFAULT_POOL_TIMEOUT_SECONDS;
  const maxIdleSeconds =
    intParam(params, "max_idle_connection_lifetime", 0) ??
    DEFAULT_MAX_IDLE_CONNECTION_LIFETIME_SECONDS;

  return {
    host,
    port,
    user,
    schema,
    poolConfig: {
      host,
      port,
      user,
      database,
      max: intParam(params, "connection_limit", 1) ?? defaultConnectionLimit(),
      // pg applies this both to opening a connection and to waiting for a
      // free one; 0 waits without limit, as Prisma's pool_timeout=0 does.
      connectionTimeoutMillis: poolTimeoutSeconds * 1000,
      // pg closes idle clients after 10s by default; keep them as long as
      // Prisma's pool does, so quiet periods do not force new logins. 0 keeps
      // them open, as Prisma's max_idle_connection_lifetime=0 does.
      idleTimeoutMillis: maxIdleSeconds * 1000,
      application_name: params.get("application_name") ?? undefined,
      ...(schema !== undefined ? { options: searchPathOption(schema) } : {}),
      ssl: {
        rejectUnauthorized: true,
        ...(caFile !== null ? { ca: readFileSync(caFile, "utf8") } : {}),
      },
    },
  };
};

/**
 * Creates a Prisma driver adapter whose pool signs a fresh RDS IAM
 * authentication token for every new connection. Tokens are valid for 15
 * minutes, but RDS checks them only at login, so open connections outlive
 * them. Region and credentials come from the AWS SDK default chain.
 */
export const createIamAuthPrismaAdapter = (databaseUrl: string): PrismaPg => {
  const { host, port, user, poolConfig, schema } =
    parseIamConnectionConfig(databaseUrl);
  const signer = new Signer({ hostname: host, port, username: user });

  return new PrismaPg(
    { ...poolConfig, password: () => signer.getAuthToken() },
    {
      schema,
      onPoolError: (error) =>
        logger.warn(`Postgres idle connection error: ${error.message}`),
    },
  );
};
