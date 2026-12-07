import { clsx } from "clsx";
import { cva } from "class-variance-authority";
import { SquareArrowOutUpRight, type IconComponent } from "@langfuse/icons";
import Link from "next/link";
import {
  type ButtonHTMLAttributes,
  type MouseEventHandler,
  type Ref,
} from "react";

import { Spinner } from "@/src/components/design-system/Spinner/Spinner.pure";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md transition-colors focus-visible:outline-hidden focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-foreground/20",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80 focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        outline:
          "border border-border-contrast bg-background hover:bg-accent hover:text-accent-foreground focus-visible:border-foreground/40 focus-visible:ring-foreground/10",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:ring-foreground/20",
        ghost:
          "hover:bg-accent hover:text-accent-foreground focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        // TODO: Migrate callers off the text variant, then remove it.
        /** Inline text action: muted, underlined, no box. */
        text: "text-muted-foreground hover:text-foreground underline focus-visible:ring-foreground/20",
      },
      size: {
        default: "text-sm",
        sm: "text-xs",
      },
      width: {
        full: "w-full",
      },
    },
    compoundVariants: [
      {
        variant: ["primary", "secondary", "outline", "destructive", "ghost"],
        size: "default",
        class: "h-8 px-3 py-1",
      },
      {
        variant: ["primary", "secondary", "outline", "destructive", "ghost"],
        size: "sm",
        class: "h-7 px-2",
      },
      {
        variant: "text",
        // Keyboard focus adds padding so the focus halo clears the letters;
        // the negative margin cancels it in layout.
        class:
          "h-auto px-0 py-0 focus-visible:-mx-1 focus-visible:-my-0.5 focus-visible:px-1 focus-visible:py-0.5",
      },
      {
        variant: "outline",
        class: "aria-pressed:border-primary aria-pressed:bg-primary/5",
      },
    ],
    defaultVariants: {
      variant: "primary",
      size: "default",
    },
  },
);

type ButtonProps = {
  text: string;
  /** Stretch to the width of the parent. Used by dialog footer actions. */
  shouldFill?: boolean;
  variant?:
    | "primary"
    | "secondary"
    | "outline"
    | "destructive"
    | "ghost"
    | "text";
  size?: "default" | "sm";
} & (
  | {
      href: string;
      ref?: Ref<HTMLAnchorElement>;
      disabled?: never;
      loading?: never;
      icon?: IconComponent;
      form?: never;
      onClick?: never;
      /** Reports clicks to analytics; it cannot change navigation. */
      onAnalyticsEvent?: (event: "click") => void;
      type?: never;
    }
  | ({
      href?: never;
      ref?: Ref<HTMLButtonElement>;
      disabled?: boolean;
      form?: string;
      icon?: IconComponent;
      loading?: boolean;
      onClick?: MouseEventHandler<HTMLButtonElement>;
      onAnalyticsEvent?: never;
      type?: "button" | "submit";
      "data-state"?: string;
    } & Pick<
      ButtonHTMLAttributes<HTMLButtonElement>,
      | "id"
      | "aria-controls"
      | "aria-expanded"
      | "aria-haspopup"
      | "aria-pressed"
    >)
);

export function Button(props: ButtonProps) {
  const className = buttonVariants({
    variant: props.variant,
    size: props.size,
    width: props.shouldFill ? "full" : undefined,
    className: props.href === undefined ? "relative" : undefined,
  });
  const iconColor = props.variant === "ghost" ? "default" : "inherit";

  if (props.href !== undefined) {
    const Icon = props.icon;
    const { onAnalyticsEvent } = props;
    const onClick = onAnalyticsEvent
      ? () => onAnalyticsEvent("click")
      : undefined;
    const isExternal =
      props.href.startsWith("https://") || props.href.startsWith("http://");

    if (isExternal) {
      const hostname = new URL(props.href).hostname;
      const isLangfuseDomain =
        hostname === "langfuse.com" || hostname.endsWith(".langfuse.com");

      return (
        <a
          className={`${className} gap-1`}
          href={props.href}
          ref={props.ref}
          onClick={onClick}
          target="_blank"
          rel={isLangfuseDomain ? "noopener" : "noopener noreferrer"}
        >
          {Icon ? <Icon color={iconColor} aria-hidden /> : null}
          {props.text}
          <SquareArrowOutUpRight color={iconColor} aria-hidden />
        </a>
      );
    }

    return (
      <Link
        className={className}
        href={props.href}
        ref={props.ref}
        onClick={onClick}
      >
        {Icon ? <Icon color={iconColor} aria-hidden /> : null}
        {props.text}
      </Link>
    );
  }

  const Icon = props.icon;

  return (
    <button
      className={className}
      ref={props.ref}
      type={props.type ?? "button"}
      form={props.form}
      disabled={props.disabled || props.loading}
      onClick={props.loading || props.disabled ? undefined : props.onClick}
      aria-busy={props.loading}
      aria-label={props.text}
      id={props.id}
      aria-controls={props["aria-controls"]}
      aria-expanded={props["aria-expanded"]}
      aria-haspopup={props["aria-haspopup"]}
      aria-pressed={props["aria-pressed"]}
      data-state={props["data-state"]}
    >
      <span
        className={clsx(
          "inline-flex items-center gap-1.5",
          props.loading && "invisible",
        )}
      >
        {Icon ? <Icon color={iconColor} aria-hidden /> : null}
        {props.text}
      </span>
      {props.loading && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex h-1/2 items-center justify-center">
            <Spinner size="full" />
          </span>
        </span>
      )}
    </button>
  );
}
