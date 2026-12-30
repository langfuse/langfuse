import { TRPCError } from "@trpc/server";
import {
  AI_GATEWAY_SPEND_UNCHARGED_REASON_METADATA_KEY,
  AI_GATEWAY_UNCHARGED_REASON_UNPRICED_CANCELLED,
  InvalidRequestError,
} from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import {
  MAX_TIME_SERIES_BREAKDOWN_VALUES,
  validateQuery,
  type QueryType,
  type TypedFilter,
} from "@langfuse/shared/query";
import { executeQuery } from "@langfuse/shared/query/server";

import { GATEWAY_GROUP_SPEND_DIMENSION } from "@/src/features/ai-gateway/constants/gatewayGroupSpendDimension";
import type { GatewayTimeSeriesInterval } from "@/src/features/ai-gateway/constants/gatewayTimeSeriesIntervals";
import { GATEWAY_TRAFFIC_FILTER } from "@/src/features/ai-gateway/constants/gatewayTrafficFilter";
import { GATEWAY_UNPRICED_CANCELLED_WINDOW_DAYS } from "@/src/features/ai-gateway/constants/gatewayUnpricedCancelled";
import type { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import {
  getKeyOwnerFilter,
  type GatewayUsageScope,
} from "@/src/features/ai-gateway/server/gatewayUsageScope";

const MAX_GROUP_SPEND_MEMBERSHIPS = 10_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Gateway analytics run on the observations the gateway records into its ingestion project. */
export class GatewayAnalyticsService {
  constructor(
    private readonly configService: GatewayConfigService,
    private readonly prisma?: PrismaClient,
  ) {}

  /**
   * The project comes from the gateway config, never from the caller. With an
   * `ownUsage` scope, only usage of keys bound to that user is counted; the
   * filter is ANDed with the query's own filters, so they can only narrow it.
   */
  async executeQuery(params: {
    organizationId: string;
    query: QueryType;
    usageScope: GatewayUsageScope;
  }) {
    if (params.query.view !== "observations") {
      throw new InvalidRequestError(
        "Gateway analytics only query observations",
      );
    }
    const projectId = await this.configService.getRecordingProjectId(
      params.organizationId,
    );
    if (!projectId) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Gateway requests are not recorded",
      });
    }

    const ownerUserId = getKeyOwnerFilter(params.usageScope);
    const query: QueryType = {
      ...params.query,
      filters: [
        GATEWAY_TRAFFIC_FILTER,
        ...(ownerUserId === undefined ? [] : [keyOwnerFilter(ownerUserId)]),
        ...params.query.filters,
      ],
    };
    const validation = validateQuery(query, "v2");
    if (!validation.valid) throw new InvalidRequestError(validation.reason);

    return executeQuery(projectId, query, "v2", true);
  }

  /**
   * Time-series gateway spend for up to `MAX_TIME_SERIES_BREAKDOWN_VALUES`
   * selected groups, returning one total-spend series per group tagged with
   * `aiGatewayGroupId` (never broken down into single users).
   */
  async executeGroupSpendQuery(params: {
    organizationId: string;
    groupIds: string[];
    fromTimestamp: string;
    toTimestamp: string;
    granularity: GatewayTimeSeriesInterval;
  }): Promise<Array<Record<string, unknown>>> {
    if (!this.prisma) {
      throw new Error("Prisma client is required for group spend queries");
    }
    const projectId = await this.configService.getRecordingProjectId(
      params.organizationId,
    );
    if (!projectId) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "Gateway requests are not recorded",
      });
    }

    const uniqueGroupIds = [...new Set(params.groupIds)];
    if (uniqueGroupIds.length === 0) return [];
    if (uniqueGroupIds.length > MAX_TIME_SERIES_BREAKDOWN_VALUES) {
      throw new InvalidRequestError(
        `Cannot break down more than ${MAX_TIME_SERIES_BREAKDOWN_VALUES} groups at once`,
      );
    }

    const memberships = await this.prisma.groupMembership.findMany({
      where: {
        groupId: { in: uniqueGroupIds },
        group: { orgId: params.organizationId },
        organizationMembership: { orgId: params.organizationId },
      },
      select: {
        groupId: true,
        organizationMembership: { select: { userId: true } },
      },
      orderBy: [{ groupId: "asc" }, { id: "asc" }],
      take: MAX_GROUP_SPEND_MEMBERSHIPS + 1,
    });
    if (memberships.length > MAX_GROUP_SPEND_MEMBERSHIPS) {
      throw new InvalidRequestError(
        "Selected groups have too many members to plot individually. Narrow the selection.",
      );
    }

    const runCostSeries = (userIds: string[]) => {
      const query: QueryType = {
        view: "observations",
        dimensions: [],
        metrics: [{ measure: "totalCost", aggregation: "sum" }],
        filters: [
          GATEWAY_TRAFFIC_FILTER,
          {
            column: "aiGatewayKeyOwnerUserId",
            operator: "any of",
            value: userIds,
            type: "stringOptions",
          },
        ],
        timeDimension: { granularity: params.granularity },
        fromTimestamp: params.fromTimestamp,
        toTimestamp: params.toTimestamp,
        orderBy: null,
        chartConfig: { type: "BAR_TIME_SERIES" },
      };
      const validation = validateQuery(query, "v2");
      if (!validation.valid) throw new InvalidRequestError(validation.reason);
      return executeQuery(projectId, query, "v2", true);
    };

    const userIdsByGroupId = new Map<string, Set<string>>();
    for (const membership of memberships) {
      const users = userIdsByGroupId.get(membership.groupId) ?? new Set();
      users.add(membership.organizationMembership.userId);
      userIdsByGroupId.set(membership.groupId, users);
    }

    const perGroupRows = await Promise.all(
      uniqueGroupIds.map(async (groupId) => {
        const memberUserIds = [...(userIdsByGroupId.get(groupId) ?? [])];
        if (memberUserIds.length === 0) return [];
        const rows = await runCostSeries(memberUserIds);
        if (!rows.some((row) => Number(row.sum_totalCost ?? 0) > 0)) {
          return [];
        }
        return rows.map((row) => ({
          ...row,
          [GATEWAY_GROUP_SPEND_DIMENSION]: groupId,
        }));
      }),
    );

    return perGroupRows.flat();
  }

  /**
   * Spend-limited gateway requests on unpriced models cancelled mid-stream
   * in the last 7 days, which were charged $0 because no provider cost arrived.
   */
  async getUnpricedCancelledCount(params: {
    organizationId: string;
  }): Promise<{ count: number }> {
    const projectId = await this.configService.getRecordingProjectId(
      params.organizationId,
    );
    if (!projectId) return { count: 0 };

    const to = new Date();
    const from = new Date(
      to.getTime() - GATEWAY_UNPRICED_CANCELLED_WINDOW_DAYS * DAY_MS,
    );
    const query: QueryType = {
      view: "observations",
      dimensions: [],
      metrics: [{ measure: "count", aggregation: "count" }],
      filters: [
        GATEWAY_TRAFFIC_FILTER,
        {
          column: "metadata",
          type: "stringObject",
          key: AI_GATEWAY_SPEND_UNCHARGED_REASON_METADATA_KEY,
          operator: "=",
          value: AI_GATEWAY_UNCHARGED_REASON_UNPRICED_CANCELLED,
        },
      ],
      timeDimension: null,
      fromTimestamp: from.toISOString(),
      toTimestamp: to.toISOString(),
      orderBy: null,
      chartConfig: { type: "NUMBER" },
    };
    const validation = validateQuery(query, "v2");
    if (!validation.valid) throw new InvalidRequestError(validation.reason);

    const rows = await executeQuery(projectId, query, "v2", true);
    const count = Number(rows[0]?.count_count ?? 0);
    return { count: Number.isFinite(count) ? count : 0 };
  }
}

function keyOwnerFilter(
  ownerUserId: string,
): TypedFilter<"observations", "v2"> {
  return {
    column: "aiGatewayKeyOwnerUserId",
    operator: "any of",
    value: [ownerUserId],
    type: "stringOptions",
  };
}
