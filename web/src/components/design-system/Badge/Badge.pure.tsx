/* eslint-disable @repo/component-file-structure */
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import clsx from "clsx";
import { type IconComponent } from "@langfuse/icons";
import { type ComponentPropsWithoutRef, type ElementType } from "react";

const badgeVariants = cva(
  "group/badge inline-flex w-fit max-w-full min-w-0 shrink-0 items-center rounded-sm border font-mono text-xs font-normal",
  {
    variants: {
      size: {
        /** Odd heights, so 9px mono caps and digits centre on whole pixels. */
        lg: "gap-1.5 px-2",
        default: "gap-1.5 pl-2",
        md: "gap-1 px-1.5",
        sm: "gap-1 px-1.5",
      },
      /**
       * Neutrals are named by appearance, status colours by state, category
       * colours by hue. Every coloured fill carries a same-hue
       * hairline tuned to error's border-to-fill lightness gap, in both modes.
       */
      color: {
        outline: "border-border bg-transparent text-foreground-secondary",
        /** Translucent, so the chip stays visible on muted, hovered and selected rows. */
        filled:
          "border-transparent bg-foreground/5 text-foreground-secondary dark:bg-foreground/10",
        inverted: "border-transparent bg-primary text-primary-foreground",
        /** Grey fill with a hairline: the status look without a state. */
        neutral:
          "border-foreground/3 bg-foreground/5 text-foreground-secondary dark:border-foreground/6 dark:bg-foreground/10",
        error:
          "border-red-100/55 bg-red-50 text-red-800 dark:border-dark-red/5 dark:bg-light-red/40 dark:text-dark-red/90",
        warning:
          "border-yellow-200/55 bg-yellow-50 text-yellow-800 dark:border-dark-yellow/6 dark:bg-light-yellow/80 dark:text-dark-yellow",
        success:
          "border-emerald-100/55 bg-emerald-50 text-emerald-800 dark:border-dark-green/6 dark:bg-light-green dark:text-dark-green",
        info: "border-blue-100/55 bg-blue-50 text-blue-800 dark:border-dark-blue/8 dark:bg-light-blue dark:text-dark-blue",
        violet:
          "border-category-violet-highlight/14 bg-category-violet-highlight/30 text-category-violet-foreground dark:border-category-violet-highlight/20 dark:bg-category-violet-highlight/45",
        blue: "border-category-blue-highlight/14 bg-category-blue-highlight/30 text-category-blue-foreground dark:border-category-blue-highlight/20 dark:bg-category-blue-highlight/45",
        teal: "border-category-teal-highlight/14 bg-category-teal-highlight/30 text-category-teal-foreground dark:border-category-teal-highlight/20 dark:bg-category-teal-highlight/45",
        green:
          "border-category-green-highlight/14 bg-category-green-highlight/30 text-category-green-foreground dark:border-category-green-highlight/20 dark:bg-category-green-highlight/45",
        amber:
          "border-category-amber-highlight/14 bg-category-amber-highlight/30 text-category-amber-foreground dark:border-category-amber-highlight/20 dark:bg-category-amber-highlight/45",
        pink: "border-category-pink-highlight/14 bg-category-pink-highlight/30 text-category-pink-foreground dark:border-category-pink-highlight/20 dark:bg-category-pink-highlight/45",
      },
      /** A trailing icon carries its own side bearing, so less padding after it. */
      hasTrailingIcon: {
        true: "",
        false: "",
      },
      interactive: {
        true: "cursor-pointer transition-opacity hover:opacity-80 ring-offset-background focus-visible:ring-ring focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden",
        false: "",
      },
      shouldWrap: {
        true: "h-auto leading-snug",
        false: "leading-none",
      },
    },
    compoundVariants: [
      { size: "lg", shouldWrap: false, className: "h-5.75" },
      { size: "default", shouldWrap: false, className: "h-5.25" },
      { size: "md", shouldWrap: false, className: "h-4.75" },
      { size: "sm", shouldWrap: false, className: "h-4.25" },
      { size: "default", hasTrailingIcon: true, className: "pr-1.5" },
      { size: "default", hasTrailingIcon: false, className: "pr-2" },
    ],
    defaultVariants: {
      color: "outline",
      size: "default",
      hasTrailingIcon: false,
      interactive: false,
      shouldWrap: false,
    },
  },
);

type BadgeShellProps = Omit<
  ComponentPropsWithoutRef<"span">,
  "className" | "style"
> &
  VariantProps<typeof badgeVariants> & {
    asChild?: boolean;
    /** When set, the shell renders as a `<button type="button">` and calls this on click. */
    onDismiss?: () => void;
  };

/**
 * Low-level primitive for specialized badges that require custom content.
 * Prefer `Badge` in most cases!
 * This export is against the file-structure rules of the codebase,
 * it was added intentionally and should not be changed!
 */
export function BadgeShell({
  asChild = false,
  color,
  size,
  interactive,
  shouldWrap,
  hasTrailingIcon,
  onDismiss,
  ...props
}: BadgeShellProps) {
  const Component = ((): ElementType => {
    if (asChild) return Slot;
    if (onDismiss != null) return "button";
    return "span";
  })();

  return (
    <Component
      {...props}
      {...(onDismiss != null && { type: "button", onClick: onDismiss })}
      className={badgeVariants({
        color,
        size,
        interactive: interactive || onDismiss != null,
        shouldWrap: shouldWrap ?? false,
        hasTrailingIcon: hasTrailingIcon ?? false,
      })}
    />
  );
}

type BadgeProps = Omit<BadgeShellProps, "asChild" | "children"> & {
  text: string;
  /** Key shown muted before the value, e.g. `env` before `production`. */
  label?: string;
  leadingIcon?: IconComponent;
  trailingIcon?: IconComponent;
};

/**
 * Pick the colour by the badge's job:
 * - `filled`: tables and lists; scans down a column.
 * - `outline` (default): headers, titles, menus.
 * - `inverted`: use rarely; it pulls a lot of attention. At most one per surface.
 * - `error`, `warning`, `success`, `info`: a state, never decoration.
 * - `neutral`: a status slot with no state to signal.
 * - Category hues (`violet`, `blue`, `teal`, `green`, `amber`, `pink`): tell
 *   categories apart.
 *
 * Text keeps the case it is written in.
 *
 * Borderless inline metrics and links use `Metric`, not `Badge`. Full guidance with
 * examples: `Badge.mdx` (Storybook "Guidance").
 */
export function Badge({
  color,
  text,
  label,
  title,
  interactive,
  shouldWrap,
  leadingIcon: LeadingIcon,
  trailingIcon: TrailingIcon,
  ...props
}: BadgeProps) {
  return (
    <BadgeShell
      color={color}
      interactive={interactive}
      shouldWrap={shouldWrap}
      hasTrailingIcon={TrailingIcon != null}
      {...props}
    >
      {LeadingIcon && <LeadingIcon aria-hidden size="sm" />}
      {label && <span className="shrink-0 py-0.5">{label}:</span>}
      <span
        className={clsx(
          // min-w-0 lets the text shrink inside the badge so it truncates.
          "min-w-0 py-0.5",
          shouldWrap ? "break-words whitespace-normal" : "truncate",
        )}
        title={title ?? (interactive ? undefined : text)}
      >
        {text}
      </span>
      {TrailingIcon && <TrailingIcon aria-hidden size="sm" />}
    </BadgeShell>
  );
}
