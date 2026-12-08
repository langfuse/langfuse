import { cva } from "class-variance-authority";
import { SquareArrowOutUpRight, type IconComponent } from "@langfuse/icons";
import Link from "next/link";
import {
  type ButtonHTMLAttributes,
  type MouseEventHandler,
  type Ref,
} from "react";

import { getExternalLinkAttributes } from "../internal/fns/getExternalLinkAttributes.pure";

// Offset the focus padding so the focus ring clears the text without shifting layout.
const inlineButtonClasses = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-md transition-colors focus-visible:outline-hidden focus-visible:ring-3 disabled:cursor-not-allowed disabled:opacity-50 text-muted-foreground hover:text-foreground underline focus-visible:ring-foreground/20 h-auto px-0 py-0 focus-visible:-mx-1 focus-visible:-my-0.5 focus-visible:px-1 focus-visible:py-0.5",
);

type InlineButtonProps = {
  text: string;
} & (
  | {
      href: string;
      ref?: Ref<HTMLAnchorElement>;
      disabled?: never;
      icon?: IconComponent;
      onClick?: never;
    }
  | ({
      href?: never;
      ref?: Ref<HTMLButtonElement>;
      disabled?: boolean;
      icon?: IconComponent;
      onClick?: MouseEventHandler<HTMLButtonElement>;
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

/** Underlined action for use alongside text. */
export function InlineButton(props: InlineButtonProps) {
  const className = inlineButtonClasses();
  const Icon = props.icon;

  if (props.href !== undefined) {
    const externalLinkAttributes = getExternalLinkAttributes(props.href);

    if (externalLinkAttributes) {
      return (
        <a
          className={`${className} gap-1`}
          href={props.href}
          ref={props.ref}
          {...externalLinkAttributes}
        >
          {Icon ? <Icon color="inherit" aria-hidden /> : null}
          {props.text}
          <SquareArrowOutUpRight color="inherit" aria-hidden />
        </a>
      );
    }

    return (
      <Link className={className} href={props.href} ref={props.ref}>
        {Icon ? <Icon color="inherit" aria-hidden /> : null}
        {props.text}
      </Link>
    );
  }

  return (
    <button
      className={className}
      ref={props.ref}
      type="button"
      disabled={props.disabled}
      onClick={props.disabled ? undefined : props.onClick}
      aria-label={props.text}
      id={props.id}
      aria-controls={props["aria-controls"]}
      aria-expanded={props["aria-expanded"]}
      aria-haspopup={props["aria-haspopup"]}
      aria-pressed={props["aria-pressed"]}
      data-state={props["data-state"]}
    >
      {Icon ? <Icon color="inherit" aria-hidden /> : null}
      {props.text}
    </button>
  );
}
