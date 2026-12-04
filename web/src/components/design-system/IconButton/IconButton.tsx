import { cva } from "class-variance-authority";
import { type IconColor, type IconComponent } from "@langfuse/icons";
import { type ComponentProps, type Ref } from "react";
import { cn } from "@/src/utils/tailwind";

const buttonVariants = cva(
  "inline-flex items-center justify-center rounded-md transition-colors focus-visible:outline-hidden focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        plain:
          "text-muted-foreground hover:text-foreground aria-expanded:text-foreground focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        ghost:
          "hover:bg-accent hover:text-accent-foreground focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        outline:
          "border border-input bg-background hover:bg-accent hover:text-accent-foreground focus-visible:border-foreground/40 focus-visible:ring-foreground/10",
        outlineDestructive:
          "border border-input bg-background hover:bg-accent hover:text-accent-foreground focus-visible:border-foreground/40 focus-visible:ring-foreground/10",
        subtle:
          "hover:bg-border aria-expanded:bg-border focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        toolbar:
          "text-muted-foreground hover:bg-accent hover:text-foreground aria-pressed:text-primary rounded-sm focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:ring-foreground/20",
      },
      size: {
        xs: "size-4 rounded-sm",
        xsTouch: "size-4 rounded-sm pointer-coarse:size-8",
        sm: "size-6",
        smTight: "size-5 rounded-sm pointer-coarse:size-8",
        md: "size-8",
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
  /**
   * `xsTouch` is `xs` that grows to a touch-sized target on coarse pointers.
   * `smTight` is `sm` in a 20px box, as tall as a line of text, and grows the same way.
   */
  size?: "xs" | "xsTouch" | "sm" | "smTight" | "md";
  variant?:
    | "ghost"
    | "plain"
    | "outline"
    | "outlineDestructive"
    | "subtle"
    | "toolbar"
    | "destructive";
};

const iconColors = {
  plain: "inherit",
  ghost: "default",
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
  return (
    <button
      {...buttonProps}
      aria-label={label}
      className={cn(buttonVariants({ size, variant }))}
      ref={ref}
      type={type}
    >
      <Icon
        size={
          variant === "toolbar" || size === "xs" || size === "xsTouch"
            ? "sm"
            : "base"
        }
        color={iconColors[variant ?? "ghost"]}
        aria-hidden
      />
    </button>
  );
}
