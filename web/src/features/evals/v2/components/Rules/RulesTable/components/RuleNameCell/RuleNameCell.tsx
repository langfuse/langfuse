/* eslint-disable no-nested-ternary */
import { EvalTargetObject } from "@langfuse/shared";

import { V4MigrationBadgeContent } from "@/src/features/v4-migration/V4MigrationBadgeContent";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus";

export function RuleNameCell({
  name,
  legacy,
  targetObject,
  onUpgrade,
}: {
  name: string;
  legacy: boolean;
  /** Trace and session transcript rules evaluate whole traces or sessions; the badge tells them apart in the list. */
  targetObject: EvalTargetObject;
  onUpgrade?: () => void;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="block truncate font-bold" title={name}>
        {name}
      </span>
      {targetObject === EvalTargetObject.TRACE_TRANSCRIPT ? (
        <Badge color="outline" size="sm" text="Trace" />
      ) : null}
      {targetObject === EvalTargetObject.SESSION_TRANSCRIPT ? (
        <Badge color="outline" size="sm" text="Session" />
      ) : null}
      {legacy ? (
        onUpgrade ? (
          <span onClick={(event) => event.stopPropagation()}>
            <V4MigrationBadgeContent
              onClick={onUpgrade}
              title="Upgrade now"
              showChevron={false}
              compact
            />
          </span>
        ) : (
          <FeatureReleaseStatus status="legacy" />
        )
      ) : null}
    </div>
  );
}
