import { Prisma } from "@langfuse/shared/src/db";
import {
  logger,
  recordIncrement,
  traceException,
} from "@langfuse/shared/src/server";

const MAX_CAUSE_DEPTH = 8;

// P1001 unreachable, P1002 and P1008 timed out, P1017 connection closed,
// P2024 no pooled connection in time, P2037 too many connections.
const POSTGRES_UNAVAILABLE_CODES = new Set([
  "P1001",
  "P1002",
  "P1008",
  "P1017",
  "P2024",
  "P2037",
]);

// SQLSTATE of a failed raw query (P2010) that describes the server: connection
// exception (08), insufficient resources (53), operator intervention (57P),
// statement timeout (57014), system error (58), serialization failure and
// deadlock (40001, 40P01).
const POSTGRES_UNAVAILABLE_SQLSTATE = /^(08|53|57P|57014|58|40001|40P01)/;

const POSTGRES_UNAVAILABLE_MESSAGES = [
  "Can't reach database server",
  "Server has closed the connection",
  "Error in PostgreSQL connection",
  "Timed out fetching a new connection",
  "the database system is starting up",
  "the database system is shutting down",
  "the database system is in recovery mode",
  "the database system is not yet accepting connections",
  "terminating connection",
  "canceling statement due to statement timeout",
  "sorry, too many clients already",
  "remaining connection slots are reserved",
  "Error opening a TLS connection",
];

// ioredis rejects with these exact messages when it has no usable connection.
const REDIS_UNAVAILABLE_MESSAGES = new Set([
  "Connection is closed.",
  "Command timed out",
  "Stream isn't writeable and enableOfflineQueue options is false",
  "Cluster isn't ready and enableOfflineQueue options is false",
  "None of startup nodes is available",
]);

// Redis replies whose condition is the server's state, not the command's.
const REDIS_UNAVAILABLE_REPLY =
  /^(CLUSTERDOWN|LOADING|TRYAGAIN|MASTERDOWN|READONLY|BUSY|NOAUTH|WRONGPASS|NOPERM|OOM)\b/;

const NETWORK_ERROR_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ETIMEDOUT",
  "ESOCKETTIMEDOUT",
  "EPIPE",
  "EHOSTUNREACH",
  "ENETUNREACH",
  "ENOTFOUND",
  "EAI_AGAIN",
]);

function isPostgresUnavailable(error: Error): boolean {
  if (
    error instanceof Prisma.PrismaClientInitializationError ||
    error instanceof Prisma.PrismaClientRustPanicError
  ) {
    return true;
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (POSTGRES_UNAVAILABLE_CODES.has(error.code)) return true;
    const sqlState = error.meta?.code;
    if (
      error.code === "P2010" &&
      typeof sqlState === "string" &&
      POSTGRES_UNAVAILABLE_SQLSTATE.test(sqlState)
    ) {
      return true;
    }
  }
  if (
    error instanceof Prisma.PrismaClientKnownRequestError ||
    error instanceof Prisma.PrismaClientUnknownRequestError
  ) {
    return POSTGRES_UNAVAILABLE_MESSAGES.some((message) =>
      error.message.includes(message),
    );
  }
  return false;
}

function isRedisUnavailable(error: Error): boolean {
  if (
    error.name === "MaxRetriesPerRequestError" ||
    error.name === "ClusterAllFailedError"
  ) {
    return true;
  }
  if (error.name === "ReplyError") {
    return REDIS_UNAVAILABLE_REPLY.test(error.message);
  }
  return REDIS_UNAVAILABLE_MESSAGES.has(error.message);
}

function isNetworkFailure(error: Error): boolean {
  const code = (error as { code?: unknown }).code;
  return (
    (typeof code === "string" && NETWORK_ERROR_CODES.has(code)) ||
    error.name === "TimeoutError"
  );
}

/** The error, its `cause`s, ioredis's `lastNodeError` and `AggregateError.errors`. */
function causeChain(error: unknown): Error[] {
  const chain: Error[] = [];
  const pending: unknown[] = [error];
  while (pending.length > 0 && chain.length < MAX_CAUSE_DEPTH) {
    const current = pending.shift();
    if (!(current instanceof Error) || chain.includes(current)) continue;
    chain.push(current);
    pending.push(
      current.cause,
      (current as { lastNodeError?: unknown }).lastNodeError,
    );
    if (current instanceof AggregateError) pending.push(...current.errors);
  }
  return chain;
}

/**
 * Whether building an event record failed because Postgres, Redis or the
 * network was unavailable, rather than because of the event. The same lookup
 * can succeed once the dependency recovers; an event's own failure repeats on
 * every attempt. Unrecognized errors count as the event's.
 */
function isDependencyUnavailableError(error: unknown): boolean {
  return causeChain(error).some(
    (cause) =>
      isPostgresUnavailable(cause) ||
      isRedisUnavailable(cause) ||
      isNetworkFailure(cause),
  );
}

/**
 * Rethrow a failure caused by an unavailable dependency, so the job fails and
 * the queue retries the batch. Any other failure drops only this event: it is
 * logged and counted, and the batch continues.
 */
export function dropEventOrRethrow(
  error: unknown,
  {
    implementation,
    projectId,
    observationId,
    fileKey,
  }: {
    implementation: "ts" | "rust";
    projectId: string;
    observationId: string;
    fileKey: string;
  },
): void {
  if (isDependencyUnavailableError(error)) throw error;
  traceException(error);
  logger.error(
    `Failed to create event record for project ${projectId} and observation ${observationId}`,
    { error, fileKey },
  );
  recordIncrement("langfuse.ingestion.otel.dropped_event", 1, {
    implementation,
    error_type: error instanceof Error ? error.name : "unknown",
  });
}
