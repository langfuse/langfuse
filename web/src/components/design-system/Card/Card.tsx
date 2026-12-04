import { cva, type VariantProps } from "class-variance-authority";
import { type ComponentPropsWithoutRef } from "react";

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

type CardProps = Omit<ComponentPropsWithoutRef<"div">, "className" | "style"> &
  VariantProps<typeof cardVariants>;

/**
 * Surface container with the standard card border, radius, shadow, and `group`
 * hover context. Callers own internal padding on child elements.
 */
export function Card({ layout, ...props }: CardProps) {
  return <div {...props} className={cardVariants({ layout })} />;
}
