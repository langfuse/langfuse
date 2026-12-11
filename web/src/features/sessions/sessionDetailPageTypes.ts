import type { ListEntry } from "@/src/features/navigate-detail-pages/DetailPageListsProvider";
import { type RouterOutputs } from "@/src/utils/api";

export type LegacySessionTrace =
  RouterOutputs["sessions"]["byIdWithScores"]["traces"][number];
export type EventSession =
  RouterOutputs["sessions"]["byIdWithScoresFromEvents"];
export type EventSessionTrace =
  RouterOutputs["sessions"]["tracesFromEvents"][number];
export type CommentCounts = Map<string, number>;

export const asCommentCounts = (
  commentCounts: Map<unknown, unknown> | undefined,
): CommentCounts | undefined => commentCounts as CommentCounts | undefined;

export const areDetailPageListsEqual = (
  left: ListEntry[] | undefined,
  right: ListEntry[] | undefined,
) => {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  return left.every((entry, index) => {
    const other = right[index];
    if (entry.id !== other?.id) return false;
    if (!entry.params && !other?.params) return true;
    return JSON.stringify(entry.params) === JSON.stringify(other?.params);
  });
};
