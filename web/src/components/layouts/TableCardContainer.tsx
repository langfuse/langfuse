import { cva, type VariantProps } from "class-variance-authority";

import { Card } from "@/src/components/ui/card";

const tableCardContainerVariants = cva(
  "flex min-h-0 flex-col overflow-hidden [&>:first-child>:first-child]:border-t-0",
  {
    variants: {
      height: {
        capped: "max-h-[60dvh]",
        fill: "",
      },
    },
    defaultVariants: {
      height: "capped",
    },
  },
);

export type TableCardHeight = NonNullable<
  VariantProps<typeof tableCardContainerVariants>["height"]
>;

export const TableCardContainer = ({
  children,
  height = "capped",
}: {
  children: React.ReactNode;
  /** `"capped"` bounds scrollable-page cards to `60dvh`; `"fill"` lets a flex parent bound the height. */
  height?: TableCardHeight;
}) => {
  return (
    <Card className={tableCardContainerVariants({ height })}>{children}</Card>
  );
};
