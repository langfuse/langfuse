import { type IconColor, type IconSize } from "@langfuse/icons";
import { HaloMark } from "@langfuse/icons/brand";

type HaloIconVariant =
  | "launcher"
  | "launcherActive"
  | "intro"
  | "heading"
  | "activityAccent"
  | "activityDestructive"
  | "field";

const haloIconVariants: Record<
  HaloIconVariant,
  { size: IconSize; color?: IconColor; className?: string }
> = {
  launcher: { size: "base" },
  launcherActive: { size: "base", className: "text-primary-accent" },
  intro: { size: "xl", color: "muted" },
  heading: { size: "xl" },
  activityAccent: { size: "base", className: "text-primary-accent mt-0.5" },
  activityDestructive: {
    size: "base",
    color: "destructive",
    className: "mt-0.5",
  },
  field: { size: "lg" },
};

/** Halo's mark at the sizes and colors its surfaces use. */
export function HaloIcon({ variant }: { variant: HaloIconVariant }) {
  const { size, color, className } = haloIconVariants[variant];

  return (
    <HaloMark
      size={size}
      color={color}
      __rawClassName={className}
      aria-hidden="true"
    />
  );
}
