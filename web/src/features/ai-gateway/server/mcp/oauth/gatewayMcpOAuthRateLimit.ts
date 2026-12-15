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

const PREFIX = "rate-limit:ai-gateway-mcp-oauth";
const LIMITS = {
  authorize: { userPoints: 10, orgPoints: 60 },
  callback: { userPoints: 20, orgPoints: null },
} as const;

let client: Redis | Cluster | null | undefined;
let connectPromise: Promise<void> | null = null;
let unavailableUntilMs = 0;

function getRedis(): Redis | Cluster | null {
  if (client === undefined) {
    client = createNewRedisInstance({
      keyPrefix: sharedEnv.REDIS_KEY_PREFIX ?? undefined,
      enableAutoPipelining: false,
      enableOfflineQueue: false,
      lazyConnect: true,
      ...redisQueueRetryOptions,
    });
  }
  return client;
}

/**
 * Enforces per-user (and for `/authorize`, per-org) rate limits on MCP OAuth
 * HTTP routes via `rate-limiter-flexible`. Writes HTTP 429 + `Retry-After` and
 * returns `true` when exceeded; fails open if rate limits are disabled or Redis
 * is temporarily unavailable.
 */
export async function rejectIfGatewayMcpOAuthRateLimited(
  res: NextApiResponse,
  params: {
    endpoint: keyof typeof LIMITS;
    userId: string;
    orgId?: string;
  },
): Promise<boolean> {
  if (env.LANGFUSE_RATE_LIMITS_ENABLED === "false") return false;
  if (Date.now() < unavailableUntilMs) return false;

  const redis = getRedis();
  if (!redis) return false;

  const { userPoints, orgPoints } = LIMITS[params.endpoint];
  const buckets = [
    {
      bucket: `${params.endpoint}:user`,
      points: userPoints,
      key: params.orgId ? `${params.orgId}:${params.userId}` : params.userId,
    },
    ...(orgPoints !== null && params.orgId
      ? [
          {
            bucket: `${params.endpoint}:org`,
            points: orgPoints,
            key: params.orgId,
          },
        ]
      : []),
  ];

  try {
    if ("status" in redis && redis.status !== "ready") {
      if (connectPromise === null) {
        connectPromise = redis.connect().finally(() => {
          connectPromise = null;
        });
      }
      await connectPromise;
    }
    for (const { bucket, points, key } of buckets) {
      await new RateLimiterRedis({
        storeClient: redis,
        keyPrefix: `${PREFIX}:${bucket}`,
        points,
        duration: 60,
        rejectIfRedisNotReady: true,
      }).consume(key);
    }
    return false;
  } catch (error) {
    if (error instanceof RateLimiterRes) {
      const retryAfter = Math.max(
        1,
        Math.ceil((error.msBeforeNext ?? 1000) / 1000),
      );
      res.setHeader("Retry-After", String(retryAfter));
      res.status(429).json({
        error: `Too many OAuth requests. Please retry in ${retryAfter} seconds.`,
      });
      return true;
    }
    unavailableUntilMs = Date.now() + 5_000;
    logger.warn("MCP OAuth rate limiter unavailable; allowing request", {
      endpoint: params.endpoint,
      orgId: params.orgId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
    return false;
  }
}
