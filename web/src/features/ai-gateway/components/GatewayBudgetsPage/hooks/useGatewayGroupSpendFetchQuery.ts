import { useMemo } from "react";

import type { GatewayAnalyticsFetchQuery } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/hooks/useGatewayAnalyticsFetchQuery";
import {
  GATEWAY_GROUP_SPEND_DIMENSION,
  NO_GATEWAY_SPEND_SUBJECT_ID,
} from "@/src/features/ai-gateway/constants/gatewayGroupSpendDimension";
import type { GatewayTimeSeriesInterval } from "@/src/features/ai-gateway/constants/gatewayTimeSeriesIntervals";
import { api } from "@/src/utils/api";

function toGranularity(value: unknown): GatewayTimeSeriesInterval {
  if (value === "week" || value === "month") return value;
  return "day";
}

/** Runs per-group spend chart queries, aggregating total spend per group rather than per user. */
export function useGatewayGroupSpendFetchQuery(
  organizationId: string,
): GatewayAnalyticsFetchQuery {
  const utils = api.useUtils();
  return useMemo(
    () => ({
      key: `aiGateway.executeGroupSpendQuery:${organizationId}`,
      fetch: (query) => {
        const groupFilter = query.filters.find(
          (filter) =>
            filter.column === GATEWAY_GROUP_SPEND_DIMENSION &&
            filter.type === "stringOptions",
        );
        const groupIds = Array.isArray(groupFilter?.value)
          ? groupFilter.value.filter(
              (id): id is string =>
                typeof id === "string" && id !== NO_GATEWAY_SPEND_SUBJECT_ID,
            )
          : [];
        if (groupIds.length === 0) return Promise.resolve([]);
        return utils.aiGateway.executeGroupSpendQuery.fetch(
          {
            orgId: organizationId,
            groupIds,
            fromTimestamp: query.fromTimestamp,
            toTimestamp: query.toTimestamp,
            granularity: toGranularity(query.timeDimension?.granularity),
            breakdownByGroup: query.dimensions.length > 0,
          },
          { trpc: { context: { skipBatch: true } } },
        );
      },
    }),
    [organizationId, utils],
  );
}
