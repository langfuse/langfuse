import { type ComponentProps } from "react";
import { Split, Sparkles, TrendingDown, TrendingUp } from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import {
  type TopicDiff,
  type TopicDiffStatus,
  topicDiffLabel,
} from "./topic-run-diff";

type BadgeColor = ComponentProps<typeof Badge>["color"];

/** Category hues: growth is neither good nor bad, so no success or error colors. */
const STATUS_BADGE: Record<
  TopicDiffStatus,
  { color: BadgeColor; icon?: ComponentProps<typeof Badge>["leadingIcon"] }
> = {
  new: { color: "blue", icon: Sparkles },
  split: { color: "violet", icon: Split },
  growing: { color: "amber", icon: TrendingUp },
  shrinking: { color: "teal", icon: TrendingDown },
  steady: { color: "filled" },
};

export function TopicDiffBadge({
  diff,
  size = "sm",
}: {
  diff: TopicDiff;
  size?: "sm" | "md";
}) {
  const { color, icon } = STATUS_BADGE[diff.status];
  return (
    <Badge
      text={topicDiffLabel(diff)}
      color={color}
      size={size}
      leadingIcon={icon}
    />
  );
}
