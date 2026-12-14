import type { ComponentProps } from "react";

import { GatewayAnalyticsFilter } from "@/src/features/ai-gateway/components/GatewayAnalyticsPage/components/GatewayAnalyticsFilter/GatewayAnalyticsFilter";

type FilterControl = Pick<
  ComponentProps<typeof GatewayAnalyticsFilter>,
  "values" | "options" | "onValueChange"
>;

export type GatewayAnalyticsFilterBarProps = {
  showGroupFilter: boolean;
  showUserFilter: boolean;
  group: FilterControl;
  user: FilterControl;
  apiKey: FilterControl;
};

/** User, group, and gateway key filters in the Overview page header. */
export function GatewayAnalyticsFilterBar({
  showGroupFilter,
  showUserFilter,
  group,
  user,
  apiKey,
}: GatewayAnalyticsFilterBarProps) {
  return (
    /* Option labels are member, group, and API key names. */
    <div className="ph-no-capture flex flex-wrap items-center gap-1">
      {showUserFilter ? (
        <GatewayAnalyticsFilter
          label="User"
          searchPlaceholder="Search users"
          {...user}
        />
      ) : null}
      {showGroupFilter ? (
        <GatewayAnalyticsFilter
          label="Group"
          searchPlaceholder="Search groups"
          {...group}
        />
      ) : null}
      <GatewayAnalyticsFilter
        label="Gateway key"
        searchPlaceholder="Search gateway keys"
        {...apiKey}
      />
    </div>
  );
}
