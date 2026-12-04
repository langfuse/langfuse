import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { type ComponentPropsWithoutRef } from "react";

const cardVariants = cva(
  "bg-background text-card-foreground group relative overflow-hidden rounded-lg border shadow-xs",
  {
    variants: {
      padding: {
        default: "p-4",
        none: "",
      },
    },
    defaultVariants: {
      padding: "default",
    },
  },
);

type CardProps = Omit<ComponentPropsWithoutRef<"div">, "className" | "style"> &
  VariantProps<typeof cardVariants> & {
    asChild?: boolean;
  };

/**
 * Surface container with the standard card border, radius, shadow, and `group`
 * hover context. Pass `asChild` to apply the card surface to a custom element.
 */
export function Card({ asChild = false, padding, ...props }: CardProps) {
  const Component = asChild ? Slot : "div";

  return <Component {...props} className={cardVariants({ padding })} />;
}
