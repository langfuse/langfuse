import { Card } from "@/src/components/ui/card";
import { cn } from "@/src/utils/tailwind";

export type TableCardMaxHeight = "viewport" | "container";

export const TableCardContainer = ({
  children,
  maxHeight = "viewport",
}: {
  children: React.ReactNode;
  /** `"viewport"` caps scrollable-page cards at `60dvh`; `"container"` lets a flex parent bound the height. */
  maxHeight?: TableCardMaxHeight;
}) => {
  return (
    <Card
      className={cn(
        "flex min-h-0 flex-col overflow-hidden [&>:first-child>:first-child]:border-t-0",
        maxHeight === "viewport" && "max-h-[60dvh]",
      )}
    >
      {children}
    </Card>
  );
};
