import type { Cluster, Redis } from "ioredis";
import type { NextApiResponse } from "next";
import { RateLimiterRedis, RateLimiterRes } from "rate-limiter-flexible";

import { env } from "@/src/env.mjs";
import { env as sharedEnv } from "@langfuse/shared/src/env";
import {
  createNewRedisInstance,
  logger,
  redisQueueRetryOptions,
} from "@langfuse/shared/src/server";

const RATE_LIMIT_KEY_PREFIX = "rate-limit:ai-gateway-mcp-oauth";
const WINDOW_SECONDS = 60;
const REDIS_RETRY_COOLDOWN_MS = 5_000;

const LIMITS = {
  authorize: { userPoints: 10, orgPoints: 60 },
  callback: { userPoints: 20, orgPoints: null },
} as const;

type OAuthRateLimitEndpoint = keyof typeof LIMITS;

type RateLimitCheckResult =
  | { limited: false }
  | { limited: true; retryAfterSeconds: number };

let rateLimitRedis: Redis | Cluster | null | undefined;
let redisConnectPromise: Promise<void> | null = null;
let redisUnavailableUntilMs = 0;

function getRateLimitRedis(): Redis | Cluster | null {
  if (rateLimitRedis === undefined) {
    rateLimitRedis = createNewRedisInstance({
      keyPrefix: sharedEnv.REDIS_KEY_PREFIX ?? undefined,
      enableAutoPipelining: false,
      enableOfflineQueue: false,
      lazyConnect: true,
      ...redisQueueRetryOptions,
    });
  }
  return rateLimitRedis;
}

async function ensureRedisReady(redis: Redis | Cluster): Promise<void> {
  if (!("status" in redis) || redis.status === "ready") return;
  if (redisConnectPromise === null) {
    redisConnectPromise = redis.connect().finally(() => {
      redisConnectPromise = null;
    });
  }
  await redisConnectPromise;
}

async function consumeBucket(
  redis: Redis | Cluster,
  bucket: string,
  points: number,
  key: string,
): Promise<RateLimitCheckResult> {
  const limiter = new RateLimiterRedis({
    storeClient: redis,
    keyPrefix: `${RATE_LIMIT_KEY_PREFIX}:${bucket}`,
    points,
    duration: WINDOW_SECONDS,
    rejectIfRedisNotReady: true,
  });
  try {
    await limiter.consume(key);
    return { limited: false };
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      return {
        limited: true,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((error.msBeforeNext ?? 1000) / 1000),
        ),
      };
    }
    throw error;
  }
}

/**
 * Enforces per-user (and for `/authorize`, per-org) rate limits on MCP OAuth
 * HTTP routes using `rate-limiter-flexible` + Redis. Returns `true` and writes
 * HTTP 429 + `Retry-After` if rate-limited; fails open if rate limits are
 * disabled or Redis is temporarily unavailable (matching `RateLimitService`).
 */
export async function rejectIfGatewayMcpOAuthRateLimited(
  res: NextApiResponse,
  params: {
    endpoint: OAuthRateLimitEndpoint;
    userId: string;
    orgId?: string;
  },
): Promise<boolean> {
  if (env.LANGFUSE_RATE_LIMITS_ENABLED === "false") return false;
  if (Date.now() < redisUnavailableUntilMs) return false;

  const redis = getRateLimitRedis();
  if (!redis) return false;

  const { userPoints, orgPoints } = LIMITS[params.endpoint];
  const userKey = params.orgId
    ? `${params.orgId}:${params.userId}`
    : params.userId;

  try {
    await ensureRedisReady(redis);
    const userRes = await consumeBucket(
      redis,
      `${params.endpoint}:user`,
      userPoints,
      userKey,
    );
    if (userRes.limited) {
      sendTooManyRequests(res, userRes.retryAfterSeconds);
      return true;
    }
    if (orgPoints !== null && params.orgId) {
      const orgRes = await consumeBucket(
        redis,
        `${params.endpoint}:org`,
        orgPoints,
        params.orgId,
      );
      if (orgRes.limited) {
        sendTooManyRequests(res, orgRes.retryAfterSeconds);
        return true;
      }
    }
    return false;
  } catch (error) {
    redisUnavailableUntilMs = Date.now() + REDIS_RETRY_COOLDOWN_MS;
    logger.warn("MCP OAuth rate limiter unavailable; allowing request", {
      endpoint: params.endpoint,
      orgId: params.orgId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return false;
  }
}

function sendTooManyRequests(
  res: NextApiResponse,
  retryAfterSeconds: number,
): void {
  res.setHeader("Retry-After", String(retryAfterSeconds));
  res.status(429).json({
    error: `Too many OAuth requests. Please retry in ${retryAfterSeconds} seconds.`,
  });
}
