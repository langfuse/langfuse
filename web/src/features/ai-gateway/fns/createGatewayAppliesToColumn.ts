import { Globe, KeyRound, User, Users } from "@langfuse/icons";

import { createBadgeListTableColumn } from "@/src/components/design-system/table/columns/createBadgeListTableColumn";
import type { LangfuseColumnDef } from "@/src/components/table/types";
import { assertUnreachable } from "@/src/utils/types";

type GatewayAppliesToAssignment =
  | { id: string; scope: "ORGANIZATION"; label: string }
  | { id: string; scope: "GROUP"; label: string | null }
  | { id: string; scope: "USER"; label: string | null }
  | { id: string; scope: "API_KEY"; label: string | null }
  | { id: string; scope: "UNASSIGNED" };

/** Builds the shared "Applies to" badge-list column for gateway guardrails and model access policies. */
export function createGatewayAppliesToColumn<
  TRow extends { assignments: readonly GatewayAppliesToAssignment[] },
>(options: {
  size: number;
  showUnassignedWhenEmpty?: boolean;
}): LangfuseColumnDef<TRow> {
  return createBadgeListTableColumn<TRow, GatewayAppliesToAssignment>({
    accessorFn: (row) =>
      row.assignments.length > 0 || !options.showUnassignedWhenEmpty
        ? [...row.assignments]
        : [{ id: "unassigned", scope: "UNASSIGNED" }],
    id: "appliesTo",
    header: "Applies to",
    size: options.size,
    sensitive: true,
    enableResizing: false,
    getBadge: (assignment) => {
      switch (assignment.scope) {
        case "UNASSIGNED":
          return {
            key: assignment.id,
            value: "Unassigned",
            variant: "secondary",
          };
        case "ORGANIZATION":
          return {
            key: assignment.id,
            value: assignment.label,
            icon: Globe,
            variant: "secondary",
          };
        case "GROUP":
          return {
            key: assignment.id,
            value: assignment.label ?? "Group",
            icon: Users,
            variant: "secondary",
          };
        case "USER":
          return {
            key: assignment.id,
            value: assignment.label ?? "User",
            icon: User,
            variant: "secondary",
          };
        case "API_KEY":
          return {
            key: assignment.id,
            value: assignment.label ?? "API key",
            icon: KeyRound,
            variant: "secondary",
          };
        default:
          return assertUnreachable(assignment);
      }
    },
  });
}
