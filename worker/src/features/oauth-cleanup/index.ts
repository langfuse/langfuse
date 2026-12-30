import { Prisma, prisma } from "@langfuse/shared/src/db";
import { logger } from "@langfuse/shared/src/server";

import { PeriodicExclusiveRunner } from "../../utils/PeriodicExclusiveRunner";

/** BATCH_SIZE bounds each delete, so a large backlog never holds long locks. */
const BATCH_SIZE = 1000;
const INTERVAL_MS = 60 * 60 * 1000;

/**
 * deleteExpiredOAuthRows deletes one batch each of expired OAuth tokens,
 * grants and flow state. Expiry is stored in UTC, so `now` is compared in UTC
 * whatever the session's timezone. Used refresh tokens stay until they
 * expire, so replay detection is unaffected.
 */
export async function deleteExpiredOAuthRows(
  now = new Date(),
  db: Pick<Prisma.TransactionClient, "$executeRaw"> = prisma,
) {
  const nowUtc = Prisma.sql`(${now}::timestamptz AT TIME ZONE 'UTC')`;
  const expiredTokens = await db.$executeRaw`
    DELETE FROM oauth_tokens WHERE id IN (
      SELECT id FROM oauth_tokens WHERE expires_at <= ${nowUtc}
      LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED
    )`;
  const grants = await db.$executeRaw`
    DELETE FROM oauth_grants WHERE id IN (
      SELECT id FROM oauth_grants WHERE expires_at <= ${nowUtc}
      LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED
    )`;
  const flowState = await db.$executeRaw`
    DELETE FROM oauth_flow_state WHERE (kind, id) IN (
      SELECT kind, id FROM oauth_flow_state WHERE expires_at <= ${nowUtc}
      LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED
    )`;
  return { expiredTokens, grants, flowState };
}

/** OAuthCleaner deletes expired OAuth rows hourly, and again right away while batches come back full. */
export class OAuthCleaner extends PeriodicExclusiveRunner {
  protected get defaultIntervalMs(): number {
    return INTERVAL_MS;
  }

  constructor() {
    super({
      name: "OAuthCleaner",
      metricName: "oauth_cleaner",
      lockKey: "langfuse:oauth-cleaner",
      lockTtlSeconds: 300,
    });
  }

  protected async execute(): Promise<number> {
    const deleted = await this.withLock(() => deleteExpiredOAuthRows());
    if (!deleted) return this.defaultIntervalMs;
    const counts = Object.values(deleted);
    if (counts.some((count) => count > 0)) {
      logger.info(`${this.instanceName}: Deleted expired OAuth rows`, deleted);
    }
    return counts.some((count) => count === BATCH_SIZE)
      ? 0
      : this.defaultIntervalMs;
  }
}
