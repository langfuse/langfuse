import { TRPCError } from "@trpc/server";
import { InvalidRequestError, type FilterCondition } from "@langfuse/shared";
import type { PrismaClient } from "@langfuse/shared/src/db";
import {
  MAX_TIME_SERIES_BREAKDOWN_VALUES,
  validateQuery,
  type QueryType,
} from "@langfuse/shared/query";
import { executeQuery } from "@langfuse/shared/query/server";

import { GATEWAY_GROUP_SPEND_DIMENSION } from "@/src/features/ai-gateway/constants/gatewayGroupSpendDimension";
import type { GatewayTimeSeriesInterval } from "@/src/features/ai-gateway/constants/gatewayTimeSeriesIntervals";
import { GATEWAY_TRAFFIC_FILTER } from "@/src/features/ai-gateway/constants/gatewayTrafficFilter";
import type { GatewayConfigService } from "@/src/features/ai-gateway/server/config/gatewayConfigService";
import {
  getKeyOwnerFilter,
  type GatewayUsageScope,
} from "@/src/features/ai-gateway/server/gatewayUsageScope";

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
   * Time-series gateway spend for selected groups, aggregated per group
   * (never broken down into single users). When `breakdownByGroup` is true,
   * each selected group produces one total-spend series tagged with
   * `aiGatewayGroupId`; when false, returns one combined series deduplicated
   * across overlapping group memberships.
   */
  async executeGroupSpendQuery(params: {
    organizationId: string;
    groupIds: string[];
    fromTimestamp: string;
    toTimestamp: string;
    granularity: GatewayTimeSeriesInterval;
    breakdownByGroup: boolean;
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
    if (
      params.breakdownByGroup &&
      uniqueGroupIds.length > MAX_TIME_SERIES_BREAKDOWN_VALUES
    ) {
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
    });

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

    if (!params.breakdownByGroup) {
      const allUserIds = [
        ...new Set(
          memberships.map(
            (membership) => membership.organizationMembership.userId,
          ),
        ),
      ];
      if (allUserIds.length === 0) return [];
      return runCostSeries(allUserIds);
    }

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
}

function keyOwnerFilter(ownerUserId: string): FilterCondition {
  return {
    column: "aiGatewayKeyOwnerUserId",
    operator: "any of",
    value: [ownerUserId],
    type: "stringOptions",
  };
}
