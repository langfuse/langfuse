import { cva } from "class-variance-authority";
import { ChevronDown, ChevronUp } from "@langfuse/icons";

const expandToggleVariants = cva(
  "ring-offset-background focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-md whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
  {
    variants: {
      variant: {
        plain: "text-muted-foreground hover:text-foreground",
        underline: "text-muted-foreground hover:text-foreground underline",
        icon: "text-muted-foreground hover:text-foreground",
        section: "text-foreground font-bold",
      },
      size: {
        xs: "text-xs",
        sm: "text-sm",
      },
    },
  },
);

type ExpandToggleProps = {
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Shown while collapsed. */
  label?: string;
  /** Shown while expanded. */
  expandedLabel?: string;
  /** `plain` is muted text, `underline` adds an underline, `icon` adds a chevron, `section` styles a bold section header with a trailing chevron. */
  variant?: "plain" | "underline" | "icon" | "section";
  /** Which side of the label the icon sits on. Defaults to `right` for `section` and `left` otherwise. */
  iconPosition?: "left" | "right";
  /** Matches the text size: `xs` 12px (default), `sm` 13px (default for `section`). */
  size?: "xs" | "sm";
  /** Id of the element it shows and hides. */
  controls?: string;
};

/** Shows or hides more of a list or a clipped block of content. */
export function ExpandToggle({
  expanded,
  onExpandedChange,
  label = "Show more",
  expandedLabel = "Show less",
  variant = "plain",
  iconPosition,
  size,
  controls,
}: ExpandToggleProps) {
  const handleClick = () => {
    onExpandedChange(!expanded);
  };
  const isSection = variant === "section";
  const resolvedSize = size ?? (isSection ? "sm" : "xs");
  const resolvedIconPosition = iconPosition ?? (isSection ? "right" : "left");
  const Chevron = expanded ? ChevronUp : ChevronDown;
  const icon =
    variant === "icon" || isSection ? (
      <Chevron color={isSection ? "muted" : "inherit"} aria-hidden />
    ) : null;

  return (
    <button
      type="button"
      className={expandToggleVariants({ variant, size: resolvedSize })}
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={handleClick}
    >
      {resolvedIconPosition === "left" ? icon : null}
      {expanded ? expandedLabel : label}
      {resolvedIconPosition === "right" ? icon : null}
    </button>
  );
}
