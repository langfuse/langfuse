import Link from "next/link";
import { cva, type VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import { type IconComponent } from "@langfuse/icons";

const textLinkVariants = cva(
  "text-link hover:text-link-hover inline-block max-w-full leading-normal font-bold",
  {
    variants: {
      size: {
        xs: "text-xs",
        /** Matches surrounding body copy, for a link inside a sentence. */
        sm: "text-sm",
      },
      underline: {
        true: "underline",
        false: "",
      },
    },
    defaultVariants: {
      size: "xs",
      underline: false,
    },
  },
);

export function TextLink({
  path,
  value,
  icon,
  trailingIcon,
  onClick,
  title,
  external = false,
  size,
  underline,
}: TextLinkProps) {
  const Icon = icon;
  const TrailingIcon = trailingIcon;
  const handleClick = (event: React.MouseEvent) => {
    if (!onClick) return;
    // Preserve native new-tab gestures when the link has a real destination.
    const isModifiedClick =
      event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0;
    if (path && isModifiedClick) return;
    event.preventDefault();
    onClick(event);
  };

  return (
    <Link
      className={textLinkVariants({ size, underline })}
      href={path}
      title={title ?? value}
      prefetch={false}
      onClick={handleClick}
      {...(external && { target: "_blank", rel: "noopener noreferrer" })}
    >
      <span
        className={clsx(
          "inline-block max-w-full overflow-hidden align-middle leading-normal text-nowrap text-ellipsis",
          // Underline on the anchor does not paint through this inline-block.
          underline && "underline",
        )}
      >
        {Icon || TrailingIcon ? (
          <span className="inline-flex max-w-full items-center gap-1">
            {Icon ? <Icon size="base" /> : null}
            <span className="truncate" title={title ?? value}>
              {value}
            </span>
            {TrailingIcon ? <TrailingIcon size="base" aria-hidden /> : null}
          </span>
        ) : (
          value
        )}
      </span>
    </Link>
  );
}

/** A link shows at most one icon, either before or after its text. */
export type TextLinkIconProps =
  | { icon?: IconComponent; trailingIcon?: never }
  | { icon?: never; trailingIcon?: IconComponent };

type TextLinkProps = {
  path: string;
  value: string;
  onClick?: (event: React.MouseEvent) => void;
  title?: string;
  /** Opens in a new tab. */
  external?: boolean;
} & VariantProps<typeof textLinkVariants> &
  TextLinkIconProps;
