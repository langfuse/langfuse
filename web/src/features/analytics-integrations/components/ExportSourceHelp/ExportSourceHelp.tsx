import { type ComponentProps } from "react";
import { SquareArrowOutUpRight } from "@langfuse/icons";
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";
import { type SelectableExportSourceOption } from "@/src/features/analytics-integrations/exportSource";

type ExportSourceHelpProps = {
  options: readonly SelectableExportSourceOption[];
  docsHref: string;
  children: ComponentProps<typeof HoverCard>["children"];
};

export function ExportSourceHelp({
  options,
  docsHref,
  children,
}: ExportSourceHelpProps) {
  return (
    <HoverCard
      placement="bottom"
      openDelay={150}
      content={
        <div className="max-w-sm space-y-2 p-3 text-sm">
          {options.map((option) => (
            <div key={option.value} className="space-y-0.5">
              <div className="font-bold">{option.label}</div>
              <div className="text-muted-foreground text-xs">
                {option.description}
              </div>
            </div>
          ))}
          <div className="border-t pt-2">
            <a
              href={docsHref}
              target="_blank"
              rel="noopener noreferrer"
              className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-xs hover:underline"
            >
              For further information see
              <SquareArrowOutUpRight size="sm" aria-hidden />
            </a>
          </div>
        </div>
      }
    >
      {children}
    </HoverCard>
  );
}
