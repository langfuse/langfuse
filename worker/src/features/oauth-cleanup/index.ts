import { prisma } from "@langfuse/shared/src/db";

/** BATCH_SIZE bounds each delete, so a large backlog never holds long locks. */
const BATCH_SIZE = 1000;

/** deleteInBatches runs a bounded delete until it deletes less than a full batch. */
async function deleteInBatches(
  deleteBatch: () => Promise<number>,
): Promise<number> {
  let total = 0;
  for (;;) {
    const deleted = await deleteBatch();
    total += deleted;
    if (deleted < BATCH_SIZE) return total;
  }
}

/** GRACE_MS keeps rows a day past expiry, more than any named timezone's offset. */
const GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * deleteExpiredOAuthRows deletes the OAuth authorization server's tokens,
 * grants (with their tokens) and flow state that expired over a day ago.
 * Expired rows are never treated as live, so keeping them a little longer is
 * harmless. Used refresh tokens stay until they expire, so replay detection is
 * unaffected.
 */
export async function deleteExpiredOAuthRows(now = new Date()) {
  const cutoff = new Date(now.getTime() - GRACE_MS);
  const tokens = await deleteInBatches(
    () => prisma.$executeRaw`
      DELETE FROM oauth_tokens WHERE id IN (
        SELECT id FROM oauth_tokens WHERE expires_at < ${cutoff} LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED
      )`,
  );
  const grants = await deleteInBatches(
    () => prisma.$executeRaw`
      DELETE FROM oauth_grants WHERE id IN (
        SELECT id FROM oauth_grants WHERE expires_at < ${cutoff} LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED
      )`,
  );
  const flowState = await deleteInBatches(
    () => prisma.$executeRaw`
      DELETE FROM oauth_flow_state WHERE (kind, id) IN (
        SELECT kind, id FROM oauth_flow_state WHERE expires_at < ${cutoff} LIMIT ${BATCH_SIZE} FOR UPDATE SKIP LOCKED
      )`,
  );
  return { tokens, grants, flowState };
}
