import { Users } from "@langfuse/icons";

import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { TagShell } from "@/src/components/design-system/Tag/Tag";

export type GatewayGroupBudgetTagProps = {
  groupName: string;
};

/** Marks a user budget inherited from a group's per-member default budget. */
export function GatewayGroupBudgetTag({
  groupName,
}: GatewayGroupBudgetTagProps) {
  return (
    <CustomTooltip
      content={
        <span className="flex flex-col gap-0.5">
          <span className="font-medium">Group budget</span>
          <span className="text-muted-foreground text-xs">
            Inherited from <span className="ph-no-capture">{groupName}</span>.
            Set a custom budget for this user to override it.
          </span>
        </span>
      }
    >
      {({ getTriggerProps }) => (
        <span {...getTriggerProps()} tabIndex={0} className="inline-flex">
          <TagShell>
            <span className="ph-no-capture inline-flex items-center gap-1 py-0.5">
              <Users size="sm" aria-hidden />
              <span className="max-w-32 truncate" title={groupName}>
                {groupName}
              </span>
            </span>
          </TagShell>
        </span>
      )}
    </CustomTooltip>
  );
}
