import { cva } from "class-variance-authority";
import { type IconColor, type IconComponent } from "@langfuse/icons";
import { type ComponentProps, type Ref } from "react";

const buttonVariants = cva(
  "inline-flex items-center justify-center transition-colors focus-visible:outline-hidden focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        plain:
          "text-muted-foreground hover:text-foreground aria-expanded:text-foreground focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        ghost:
          "hover:bg-accent hover:text-accent-foreground focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80 focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        outline:
          "border border-border-hairline bg-background hover:bg-accent hover:text-accent-foreground focus-visible:border-foreground/40 focus-visible:ring-foreground/10",
        outlineDestructive:
          "border border-border-hairline bg-background hover:bg-accent hover:text-accent-foreground focus-visible:border-foreground/40 focus-visible:ring-foreground/10",
        subtle:
          "hover:bg-border aria-expanded:bg-border focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        toolbar:
          "text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:text-primary focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:ring-foreground/20",
      },
      size: {
        xs: "size-4",
        xsTouch: "size-4 pointer-coarse:size-8",
        sm: "size-6",
        md: "size-7",
      },
    },
    defaultVariants: {
      variant: "ghost",
      size: "md",
    },
  },
);

type NativeButtonProps = Omit<
  ComponentProps<"button">,
  "aria-label" | "children" | "className" | "style"
>;

type IconButtonProps = NativeButtonProps & {
  icon: IconComponent;
  label: string;
  ref?: Ref<HTMLButtonElement>;
  /** `xsTouch` is `xs` that grows to a touch-sized target on coarse pointers. */
  size?: "xs" | "xsTouch" | "sm" | "md";
  variant?:
    | "ghost"
    | "plain"
    | "secondary"
    | "outline"
    | "outlineDestructive"
    | "subtle"
    | "toolbar"
    | "destructive";
};

const iconColors = {
  plain: "inherit",
  ghost: "default",
  secondary: "inherit",
  outline: "default",
  outlineDestructive: "destructive",
  subtle: "default",
  toolbar: "inherit",
  destructive: "inherit",
} as const satisfies Record<NonNullable<IconButtonProps["variant"]>, IconColor>;

export function IconButton({
  icon: Icon,
  label,
  ref,
  size,
  type = "button",
  variant,
  ...buttonProps
}: IconButtonProps) {
  const isCompact =
    variant === "toolbar" || size === "xs" || size === "xsTouch";

  return (
    <button
      {...buttonProps}
      aria-label={label}
      className={buttonVariants({
        size,
        variant,
        className: isCompact ? "rounded-xs" : "rounded-sm",
      })}
      ref={ref}
      type={type}
    >
      <Icon
        size={isCompact ? "sm" : "base"}
        color={iconColors[variant ?? "ghost"]}
        aria-hidden
      />
    </button>
  );
}
