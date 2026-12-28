import {
  logger,
  redis as defaultRedis,
  safeMultiDel,
} from "@langfuse/shared/src/server";
import type { Cluster, Redis } from "ioredis";

const MCP_TOOLS_CACHE_PREFIX = "ai-gateway:mcp-tools:v4";
const MCP_TOOLS_REFRESH_LOCK_PREFIX = `${MCP_TOOLS_CACHE_PREFIX}-refresh`;

function toolsCacheScope(
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  userId?: string,
): string {
  return userId
    ? `${organizationId}:${serverId}:${serverUpdatedAt}:u:${userId}`
    : `${organizationId}:${serverId}:${serverUpdatedAt}`;
}

export function toolsCacheKey(
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  userId?: string,
): string {
  return `${MCP_TOOLS_CACHE_PREFIX}:${toolsCacheScope(organizationId, serverId, serverUpdatedAt, userId)}`;
}

export function toolsRefreshLockKey(
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  userId?: string,
): string {
  return `${MCP_TOOLS_REFRESH_LOCK_PREFIX}:${toolsCacheScope(organizationId, serverId, serverUpdatedAt, userId)}`;
}

export async function invalidateGatewayMcpToolsCache(
  organizationId: string,
  serverId: string,
  serverUpdatedAt: number,
  options?: { userId?: string; redis?: Redis | Cluster | null },
): Promise<void> {
  const redis = options?.redis !== undefined ? options.redis : defaultRedis;
  if (!redis) return;
  try {
    await safeMultiDel(redis, [
      toolsCacheKey(organizationId, serverId, serverUpdatedAt, options?.userId),
      toolsRefreshLockKey(
        organizationId,
        serverId,
        serverUpdatedAt,
        options?.userId,
      ),
    ]);
  } catch (error) {
    logger.warn("Failed to invalidate AI Gateway MCP tools cache", {
      organizationId,
      serverId,
      error,
    });
  }
}
