import { clsx } from "clsx";
import { cva } from "class-variance-authority";
import {
  Check,
  SquareArrowOutUpRight,
  type IconComponent,
} from "@langfuse/icons";
import Link from "next/link";
import {
  type ButtonHTMLAttributes,
  type MouseEventHandler,
  type Ref,
} from "react";

import { Spinner } from "@/src/components/design-system/Spinner/Spinner.pure";
import {
  KeyboardShortcut,
  type KeyboardShortcutProps,
} from "../KeyboardShortcut/KeyboardShortcut.pure";
import { getExternalLinkAttributes } from "../internal/fns/getExternalLinkAttributes.pure";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-sm transition-colors focus-visible:outline-hidden focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        primary:
          "bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-foreground/20",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80 focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
        outline:
          "border border-border-hairline bg-background hover:bg-accent hover:text-accent-foreground focus-visible:border-foreground/40 focus-visible:ring-foreground/10",
        destructive:
          "bg-destructive text-destructive-foreground hover:bg-destructive/90 focus-visible:ring-foreground/20",
        ghost:
          "hover:bg-accent hover:text-accent-foreground focus-visible:inset-ring focus-visible:inset-ring-foreground/40 focus-visible:ring-foreground/10",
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
        class: "h-7 px-2.5 py-1",
      },
      {
        variant: ["primary", "secondary", "outline", "destructive", "ghost"],
        size: "sm",
        class: "h-7 px-2",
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
  variant?: "primary" | "secondary" | "outline" | "destructive" | "ghost";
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
      shortcut?: never;
      successText?: never;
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
      /** Display only: draws the keys after the label. The caller binds them. */
      shortcut?: { keys: KeyboardShortcutProps["keys"] };
      /**
       * Confirms a completed action in place, e.g. "Saved", with a check icon
       * instead of the label. The caller clears it after a moment.
       */
      successText?: string;
      type?: "button" | "submit";
      "data-state"?: string;
    } & Pick<
      ButtonHTMLAttributes<HTMLButtonElement>,
      | "id"
      | "onKeyDown"
      | "tabIndex"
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
    const externalLinkAttributes = getExternalLinkAttributes(props.href);

    if (externalLinkAttributes) {
      return (
        <a
          className={`${className} gap-1`}
          href={props.href}
          ref={props.ref}
          onClick={onClick}
          {...externalLinkAttributes}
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

  const successText = props.loading ? undefined : props.successText;
  const Icon = successText ? Check : props.icon;
  const label = successText || props.text;
  const isFilled =
    props.variant === undefined ||
    props.variant === "primary" ||
    props.variant === "destructive";

  return (
    <button
      className={className}
      ref={props.ref}
      type={props.type ?? "button"}
      form={props.form}
      disabled={props.disabled || props.loading}
      onClick={props.loading || props.disabled ? undefined : props.onClick}
      onKeyDown={props.onKeyDown}
      tabIndex={props.tabIndex}
      aria-busy={props.loading}
      aria-label={label}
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
        {label}
        {props.shortcut ? (
          <span aria-hidden="true" className="inline-flex">
            <KeyboardShortcut
              keys={props.shortcut.keys}
              variant={isFilled ? "inherit" : "default"}
              size={props.size === "sm" ? "sm" : "default"}
            />
          </span>
        ) : null}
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
