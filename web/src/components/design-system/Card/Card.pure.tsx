import { cva, type VariantProps } from "class-variance-authority";
import { type ReactNode } from "react";

const cardVariants = cva(
  "text-card-foreground group relative overflow-hidden rounded-lg",
  {
    variants: {
      variant: {
        default: "bg-background border shadow-xs",
        /**
         * A quiet filled tile for grids of things to open. Its 1px edge is the
         * border colour with a lighter top, as if lit from above.
         */
        tile: "bg-surface-tile before:pointer-events-none before:absolute before:inset-0 before:rounded-[inherit] before:p-px before:content-[''] before:[background:linear-gradient(to_bottom,rgb(255_255_255/0.55)_3px,transparent_8px),hsl(var(--border)/0.7)] before:[mask:linear-gradient(#000_0_0)_content-box_exclude,linear-gradient(#000_0_0)] dark:before:[background:linear-gradient(to_bottom,rgb(255_255_255/0.05)_3px,transparent_8px),hsl(var(--border)/0.7)]",
      },
      /**
       * Fills on hover, for a card that is one click target. Draws the focus
       * halo of its link child, which the card itself would clip.
       */
      interactive: {
        true: "hover:bg-muted has-[>a:focus-visible]:ring-foreground/10 transition-colors has-[>a:focus-visible]:ring-3",
        false: "",
      },
      layout: {
        default: "",
        /** Stretches to fill a sized parent so flex children can take the remaining height. */
        fill: "flex h-full min-h-0 w-full flex-col",
      },
    },
    defaultVariants: {
      variant: "default",
      interactive: false,
      layout: "default",
    },
  },
);

type CardProps = {
  children: ReactNode;
  variant?: NonNullable<VariantProps<typeof cardVariants>["variant"]>;
  interactive?: boolean;
  layout?: NonNullable<VariantProps<typeof cardVariants>["layout"]>;
};

/**
 * Surface container with the `group` hover context: the standard card border,
 * radius and shadow, or a filled tile. Callers own internal padding on child
 * elements.
 */
export function Card({ children, variant, interactive, layout }: CardProps) {
  return (
    <div className={cardVariants({ variant, interactive, layout })}>
      {children}
    </div>
  );
}
