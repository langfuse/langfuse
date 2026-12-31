import { Badge } from "@/src/components/design-system/Badge/Badge";
import { type TopicBadge } from "./topic-change-mock";

const BADGE_COLOR = {
  NEW: "info",
  RESURFACED: "warning",
  SPIKING: "success",
  DROPPING: "error",
} as const;

/** A topic's one badge, to follow its name. */
export function TopicChangeBadge({ badge }: { badge: TopicBadge }) {
  return <Badge size="sm" color={BADGE_COLOR[badge]} text={badge} />;
}
