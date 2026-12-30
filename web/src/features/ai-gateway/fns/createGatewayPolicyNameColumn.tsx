import { Badge } from "@/src/components/design-system/Badge/Badge";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { createTableColumn } from "@/src/components/design-system/table/columns/utils/createTableColumn";
import type { GatewayTargetAssignment } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

type PolicyNameRow = {
  name: string;
  assignments: readonly GatewayTargetAssignment[];
};

/** Shared "Policy" name column showing a "Default" badge when an org-wide policy is not named "Default". */
export function createGatewayPolicyNameColumn<TRow extends PolicyNameRow>() {
  return createTableColumn<TRow, string>({
    accessorFn: (row) => row.name,
    id: "name",
    header: "Policy",
    size: 240,
    minSize: 160,
    enableResizing: false,
    loadingCell: <SkeletonText length={16} />,
    renderCell: (_name, { row }) => {
      const isDefaultPolicy = row.original.assignments.some(
        (assignment) => assignment.scope === "ORGANIZATION",
      );
      const showDefaultBadge =
        isDefaultPolicy && row.original.name.trim().toLowerCase() !== "default";
      return (
        <span className="ph-no-capture flex min-w-0 items-center gap-2">
          <span className="block truncate" title={row.original.name}>
            {row.original.name}
          </span>
          {showDefaultBadge ? (
            <Badge color="outline" size="sm" text="Default" />
          ) : null}
        </span>
      );
    },
  });
}
