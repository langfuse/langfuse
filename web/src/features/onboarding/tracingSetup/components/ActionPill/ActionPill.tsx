import { ArrowRight, ArrowUpRight, type IconComponent } from "@langfuse/icons";

import type { BrandMark } from "../../types";
import { BrandMarkTile } from "../BrandMarkTile/BrandMarkTile";

type ActionPillProps = {
  text: string;
  /** A few brand marks before the text, or one icon. */
  lead: { marks: BrandMark[] } | { icon: IconComponent };
} & (
  | { href: string; onAfterClick: () => void; onClick?: never }
  | { href?: never; onClick: () => void; onAfterClick?: never }
);

const PILL =
  "hover:border-border-contrast hover:bg-muted/40 focus-visible:ring-ring inline-flex h-8 items-center gap-2 rounded-md border py-1 pr-2.5 pl-1.5 text-sm transition-colors focus-visible:ring-2 focus-visible:outline-none";

/** A quiet bordered action with marks or an icon before its text: a page on langfuse.com (↗) or a switch in the setup (→). */
export function ActionPill(props: ActionPillProps) {
  const { text, lead } = props;
  const content = (
    <>
      {"marks" in lead ? (
        <span aria-hidden="true" className="flex -space-x-1.5">
          {lead.marks.map((mark, index) => (
            <span key={index} className="ring-background rounded-full ring-2">
              <BrandMarkTile mark={mark} size="sm" />
            </span>
          ))}
        </span>
      ) : (
        <span aria-hidden="true" className="grid size-5 place-items-center">
          <lead.icon size="base" color="foreground" />
        </span>
      )}
      <span className="whitespace-nowrap">{text}</span>
      {props.href ? (
        <ArrowUpRight size="base" color="muted" aria-hidden="true" />
      ) : (
        <ArrowRight size="base" color="muted" aria-hidden="true" />
      )}
    </>
  );
  return props.href ? (
    <a
      href={props.href}
      target="_blank"
      // its links are on langfuse.com, which keeps the referrer, as the design system's own links do
      rel="noopener"
      onClick={props.onAfterClick}
      className={PILL}
    >
      {content}
    </a>
  ) : (
    <button type="button" onClick={props.onClick} className={PILL}>
      {content}
    </button>
  );
}
