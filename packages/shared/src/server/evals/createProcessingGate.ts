import type { Prisma } from "../../db";
import { withTimeout } from "../../utils/withTimeout";
import { logger } from "../logger";
import { redis } from "../redis/redis";

// Rule saves delete the key; the TTL bounds a missed delete or a fill
// that read Postgres before a concurrent save committed.
const CACHE_TTL_SECONDS = 300;
// Ingestion awaits this lookup, so a slow or unreachable Postgres must not hold it.
const LOOKUP_TIMEOUT_MS = 2_000;
// After a failed lookup the fallback answer is cached briefly, so an outage
// costs one slow lookup per project per window instead of one per batch. A
// project without a last known rate admits nothing, so a Postgres outage
// cannot admit every project's work at once.
const FAILURE_TTL_SECONDS = 30;
// A failed lookup falls back to this copy, so an outage does not drop an active project's work.
const LAST_KNOWN_TTL_SECONDS = 4 * 3600;

/**
 * The largest sampling rate of the rules, or 0 without any. A gate's rules
 * sample on one deterministic value, such as the trace ID, so the largest rate
 * admits every rule's sample.
 */
export function maxRuleSampling(rules: { sampling: Prisma.Decimal }[]): number {
  if (rules.length === 0) return 0;
  const sampling = Math.max(...rules.map((rule) => Number(rule.sampling)));
  return Math.min(1, Math.max(0, sampling));
}

/**
 * A per-project processing gate that caches the sampling rate `lookupSampling`
 * returns in Redis. A failed or timed-out lookup returns the last known rate;
 * without one it caches 0 briefly and propagates.
 */
export function createProcessingGate({
  label,
  cacheKeyPrefix,
  lookupSampling,
}: {
  /** Names the gate in logs and errors as it reads mid-sentence, such as "trace evals". */
  label: string;
  cacheKeyPrefix: string;
  /** The project's sampling rate, between 0 and 1. */
  lookupSampling: (projectId: string) => Promise<number>;
}) {
  const sentenceLabel = label.charAt(0).toUpperCase() + label.slice(1);
  const cacheKey = (projectId: string) => `${cacheKeyPrefix}:${projectId}`;
  const lastKnownKey = (projectId: string) =>
    `${cacheKeyPrefix}:last-known:${projectId}`;

  async function getSampling(projectId: string): Promise<number> {
    const cached = await readCache(cacheKey(projectId));
    if (cached !== null) return cached;
    let sampling: number;
    try {
      sampling = await withTimeout(
        lookupSampling(projectId),
        LOOKUP_TIMEOUT_MS,
        `${sentenceLabel} processing state lookup timed out`,
      );
    } catch (error) {
      const lastKnown = await readCache(lastKnownKey(projectId));
      await writeCache(
        cacheKey(projectId),
        lastKnown ?? 0,
        FAILURE_TTL_SECONDS,
      );
      if (lastKnown === null) throw error;
      logger.warn(
        `${sentenceLabel} processing state lookup failed, keeping the last known sampling`,
        { projectId, lastKnown, error },
      );
      return lastKnown;
    }
    await writeCache(cacheKey(projectId), sampling, CACHE_TTL_SECONDS);
    await writeCache(lastKnownKey(projectId), sampling, LAST_KNOWN_TTL_SECONDS);
    return sampling;
  }

  async function invalidate(projectId: string): Promise<void> {
    // Separate commands: the keys can hash to different cluster slots, and one failed delete must not keep the other key.
    await Promise.all(
      [cacheKey(projectId), lastKnownKey(projectId)].map(async (key) => {
        try {
          await redis?.del(key);
        } catch (error) {
          logger.warn(`Failed to invalidate ${label} processing state`, {
            key,
            error,
          });
        }
      }),
    );
  }

  async function readCache(key: string): Promise<number | null> {
    try {
      const cached = await redis?.get(key);
      const sampling =
        cached === null || cached === undefined ? NaN : Number(cached);
      return sampling >= 0 && sampling <= 1 ? sampling : null;
    } catch (error) {
      logger.warn(`Failed to read cached ${label} processing state`, {
        key,
        error,
      });
      return null;
    }
  }

  async function writeCache(
    key: string,
    sampling: number,
    ttlSeconds: number,
  ): Promise<void> {
    try {
      await redis?.set(key, String(sampling), "EX", ttlSeconds);
    } catch (error) {
      logger.warn(`Failed to cache ${label} processing state`, {
        key,
        error,
      });
    }
  }

  return { getSampling, invalidate };
}
