import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { type IconComponent } from "@langfuse/icons";
import { type ComponentPropsWithoutRef, type Ref } from "react";
import { cn } from "@/src/utils/tailwind";

const inputContentVariants = cva("", {
  variants: {
    contentLayout: {
      none: null,
      text: "min-w-14 px-3 py-2",
      spread: "flex min-w-0 items-center justify-between gap-1 px-3 py-2",
    },
  },
});

const inputSlotVariants = cva(
  "placeholder:text-muted-foreground disabled:cursor-not-allowed",
  {
    variants: {
      segmented: {
        true: "h-full min-w-0 flex-1 border-0 bg-transparent py-0 shadow-none outline-hidden focus:ring-0",
        false: null,
      },
      mono: {
        true: "font-mono text-xs",
        false: "text-sm",
      },
    },
    defaultVariants: {
      mono: false,
    },
  },
);

const inputControlVariants = cva(
  "bg-background placeholder:text-muted-foreground disabled:bg-muted/50 w-full rounded-md border file:border-0 file:bg-transparent file:text-sm file:font-bold focus-visible:outline-hidden disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      height: {
        fixed: "h-8",
        auto: "h-auto",
      },
      focusTarget: {
        self: null,
        within: null,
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
          "border-input focus-visible:border-foreground/40 focus-visible:ring-foreground/10 focus-visible:ring-3",
      },
      disabled: {
        true: "bg-muted/50 cursor-not-allowed opacity-50",
        false: null,
      },
      mono: {
        true: "font-mono text-xs",
        false: "text-sm",
      },
    },
    defaultVariants: {
      error: false,
      mono: false,
      height: "fixed",
      focusTarget: "self",
    },
    compoundVariants: [
      {
        segmented: true,
        error: false,
        className:
          "focus-within:border-foreground/40 focus-within:ring-foreground/10 focus-within:ring-3",
      },
      {
        segmented: true,
        error: true,
        className: "focus-within:ring-destructive/40 focus-within:ring-3",
      },
      {
        focusTarget: "within",
        error: false,
        className:
          "focus-within:border-foreground/40 focus-within:ring-foreground/10 focus-within:ring-3",
      },
      {
        focusTarget: "within",
        error: true,
        className: "focus-within:ring-destructive/40 focus-within:ring-3",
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
    "height" | "focusTarget" | "focused"
  > & {
    contentLayout: "none" | "text" | "spread";
    ref?: Ref<HTMLDivElement>;
    error?: boolean;
    disabled?: boolean;
    /** Monospace text, one type step below the default. */
    mono?: boolean;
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
  focusTarget,
  focused,
  error,
  disabled,
  mono,
  trailingAction,
  prefix,
  ref,
  ...props
}: InputControlProps) {
  const segmented = prefix !== undefined || trailingAction !== undefined;
  const controlClassName = inputControlVariants({
    height,
    focusTarget,
    focused,
    segmented,
    error,
    disabled,
    mono,
  });
  const PrefixIcon = prefix?.icon;
  const slotClassName = cn(
    inputContentVariants({ contentLayout }),
    inputSlotVariants({ segmented, mono }),
    !segmented && controlClassName,
  );

  if (!segmented) {
    return <Slot ref={ref} className={slotClassName} {...props} />;
  }

  const TrailingActionIcon = trailingAction?.icon;
  return (
    <div
      ref={ref}
      className={cn("relative", controlClassName)}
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
          className={cn(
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
          className={cn(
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
