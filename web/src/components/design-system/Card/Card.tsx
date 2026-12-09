import { cva, type VariantProps } from "class-variance-authority";
import { type ReactNode } from "react";

const cardVariants = cva(
  "bg-background text-card-foreground group relative overflow-hidden rounded-lg border shadow-xs",
  {
    variants: {
      layout: {
        default: "",
        /** Stretches to fill a sized parent so flex children can take the remaining height. */
        fill: "flex h-full min-h-0 w-full flex-col",
      },
    },
    defaultVariants: {
      layout: "default",
    },
  },
);

type CardProps = {
  children: ReactNode;
  layout?: NonNullable<VariantProps<typeof cardVariants>["layout"]>;
};

/**
 * Surface container with the standard card border, radius, shadow, and `group`
 * hover context. Callers own internal padding on child elements.
 */
function CardRoot({ children, layout }: CardProps) {
  return <div className={cardVariants({ layout })}>{children}</div>;
}

/** A keyboard-operable action that fills a card while preserving its surface and focus treatment. */
function CardAction({
  children,
  label,
  onClick,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="hover:bg-accent/50 focus-visible:ring-ring flex w-full items-center gap-3 p-4 text-left text-sm focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
    >
      {children}
    </button>
  );
}

export const Card = Object.assign(CardRoot, { Action: CardAction });
