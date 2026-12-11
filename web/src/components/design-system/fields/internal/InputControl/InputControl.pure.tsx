import { clsx } from "clsx";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { type IconComponent } from "@langfuse/icons";
import { type ComponentPropsWithoutRef, type Ref } from "react";

const inputControlVariants = cva(
  "placeholder:text-muted-foreground disabled:bg-muted/50 w-full rounded-md border file:border-0 file:bg-transparent file:text-sm file:font-bold focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      size: {
        default: "text-sm",
        sm: "text-xs",
      },
      height: {
        fixed: null,
        auto: "h-auto",
      },
      showFocusWithin: {
        true: null,
        false: null,
      },
      focused: {
        true: null,
        false: null,
      },
      segmented: {
        true: "flex min-w-0 items-center overflow-hidden",
        false: null,
      },
      error: {
        true: "border-destructive focus-visible:ring-destructive/40 focus-visible:ring-3 [&_svg]:text-destructive",
        false:
          "focus-visible:border-foreground/40 focus-visible:ring-foreground/10 focus-visible:ring-3",
      },
      disabled: {
        true: "bg-muted/50 cursor-not-allowed opacity-50",
        false: "bg-background",
      },
    },
    defaultVariants: {
      disabled: false,
      error: false,
      height: "fixed",
      size: "default",
    },
    compoundVariants: [
      {
        height: "fixed",
        size: "default",
        className: "h-8",
      },
      {
        height: "fixed",
        size: "sm",
        className: "h-7",
      },
      {
        showFocusWithin: true,
        error: false,
        className:
          "focus-within:border-foreground/40 focus-within:ring-foreground/10 focus-within:ring-3",
      },
      {
        showFocusWithin: true,
        error: true,
        className: "focus-within:ring-destructive/40 focus-within:ring-3",
      },
      {
        focused: false,
        error: false,
        className: "border-input",
      },
      {
        focused: true,
        error: false,
        className: "border-foreground/40 ring-foreground/10 ring-3",
      },
      {
        focused: true,
        error: true,
        className: "ring-destructive/40 ring-3",
      },
    ],
  },
);

type InputControlProps = Omit<
  ComponentPropsWithoutRef<typeof Slot>,
  "className" | "prefix"
> &
  Pick<
    VariantProps<typeof inputControlVariants>,
    "height" | "focused" | "size"
  > & {
    focusTarget?: "self" | "within" | null;
    contentLayout: "none" | "text" | "spread";
    ref?: Ref<HTMLDivElement>;
    error?: boolean;
    disabled?: boolean;
    prefix?: (
      | { label: string; icon?: IconComponent }
      | { label?: never; icon: IconComponent }
    ) & { appearance?: "inline" | "segmented" };
    trailingAction?: {
      label: string;
      icon: IconComponent;
      appearance?: "inline" | "segmented";
      disabled?: boolean;
      pressed?: boolean;
      tabIndex?: number;
      onClick: () => void;
    };
  };

export function InputControl({
  contentLayout,
  height,
  size,
  focusTarget,
  focused,
  error,
  disabled,
  trailingAction,
  prefix,
  ref,
  ...props
}: InputControlProps) {
  const segmented = prefix !== undefined || trailingAction !== undefined;
  const controlVariants = {
    height,
    size,
    showFocusWithin: segmented || focusTarget === "within",
    focused: focused ?? false,
    segmented,
    error,
    disabled,
  };
  const PrefixIcon = prefix?.icon;
  const slotClassName = clsx(
    segmented
      ? [
          "placeholder:text-muted-foreground h-full min-w-0 flex-1 border-0 bg-transparent py-0 shadow-none outline-hidden focus:ring-0 disabled:cursor-not-allowed",
          size === "sm" ? "text-xs" : "text-sm",
        ]
      : inputControlVariants(controlVariants),
    contentLayout === "text" && (segmented ? "px-3" : "min-w-14 px-3 py-2"),
    contentLayout === "spread" &&
      "flex items-center justify-between gap-1 px-3",
    contentLayout === "spread" && !segmented && "min-w-0 py-2",
  );

  if (!segmented) {
    return <Slot ref={ref} className={slotClassName} {...props} />;
  }

  const TrailingActionIcon = trailingAction?.icon;
  return (
    <div
      ref={ref}
      className={clsx("relative", inputControlVariants(controlVariants))}
      onMouseDown={(event) => {
        if (!prefix) return;
        const input = event.currentTarget.querySelector("input");
        if (event.target === input) return;
        if (event.target instanceof Element && event.target.closest("button"))
          return;
        if (!input) return;
        event.preventDefault();
        input.focus();
      }}
    >
      {prefix && (
        <span
          className={clsx(
            "text-muted-foreground flex h-full shrink-0 items-center gap-1.5 font-mono text-xs",
            prefix.appearance === "inline"
              ? "pl-2.5 after:ml-0.5 after:h-4 after:w-px after:bg-border after:content-['']"
              : "bg-muted border-input border-r px-2.5",
          )}
        >
          {PrefixIcon && (
            <PrefixIcon aria-hidden="true" size="base" color="muted" />
          )}
          {prefix.label}
        </span>
      )}
      <Slot className={slotClassName} {...props} />
      {trailingAction && TrailingActionIcon && (
        <button
          type="button"
          aria-label={trailingAction.label}
          aria-pressed={trailingAction.pressed}
          disabled={disabled || trailingAction.disabled}
          tabIndex={trailingAction.tabIndex}
          className={clsx(
            "focus-visible:ring-ring flex h-full shrink-0 cursor-pointer items-center justify-center px-2.5 focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset disabled:cursor-not-allowed",
            trailingAction.appearance === "inline"
              ? "rounded-sm enabled:hover:bg-accent"
              : "bg-muted border-input border-l enabled:hover:bg-accent",
          )}
          onClick={trailingAction.onClick}
        >
          <TrailingActionIcon
            aria-hidden="true"
            size="base"
            color={error ? "destructive" : "muted"}
          />
        </button>
      )}
    </div>
  );
}
