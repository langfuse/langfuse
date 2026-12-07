import { type ComponentProps } from "react";

import { type Badge } from "@/src/components/design-system/Badge/Badge";

/** Column-level badge vocabulary: callers pick a semantic, decorative or neutral variant; the column maps it to a Badge color. */
export type BadgeVariant =
  | "destructive"
  | "error"
  | "success"
  | "warning"
  | "blue"
  | "violet"
  | "teal"
  | "emerald"
  | "purple"
  | "pink"
  | "orange"
  | "amber"
  | "green"
  | "default"
  | "outline"
  | "secondary"
  | "tertiary";

type BadgeColor = NonNullable<ComponentProps<typeof Badge>["color"]>;

const badgeVariantColors: Record<BadgeVariant, BadgeColor> = {
  destructive: "error",
  error: "error",
  success: "success",
  warning: "warning",
  blue: "blue",
  violet: "violet",
  teal: "teal",
  emerald: "green",
  purple: "violet",
  pink: "pink",
  orange: "amber",
  amber: "amber",
  green: "green",
  default: "inverted",
  outline: "outline",
  secondary: "filled",
  tertiary: "filled",
};

export function badgeVariantToColor(variant: BadgeVariant): BadgeColor {
  return badgeVariantColors[variant];
}
