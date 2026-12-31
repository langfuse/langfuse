import { KeyRound } from "@langfuse/icons";

import { type TableProps } from "@/src/components/design-system/table/Table";

/** apiKeysEmptyState is the placeholder an API key table shows under its header when it has no rows */
export function apiKeysEmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}): NonNullable<TableProps<unknown>["emptyState"]> {
  return {
    status: "empty",
    title,
    description,
    icons: [{ icon: KeyRound, tone: "neutral" }],
  };
}
