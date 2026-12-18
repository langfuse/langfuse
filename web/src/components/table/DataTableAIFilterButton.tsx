import { useState } from "react";
import { WandSparkles } from "@langfuse/icons";
import { type FilterState } from "@langfuse/shared";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { DataTableAIFilters } from "@/src/components/table/DataTableAIFilters";
import { Button } from "@/src/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/src/components/ui/popover";
import { EnableAiFeaturesDialogController } from "@/src/features/ai-features/components/EnableAiFeaturesDialogController";
import { useQueryProject } from "@/src/features/projects/hooks";

/**
 * The wand that opens the AI filter prompt. While the organization has AI
 * features off, it opens the enable dialog instead.
 */
export function DataTableAIFilterButton({
  onFiltersGenerated,
}: {
  onFiltersGenerated: (filters: FilterState) => void;
}) {
  const { organization } = useQueryProject();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <EnableAiFeaturesDialogController
      organizationId={organization?.id}
      requirement="AI filters require AI features to be enabled for this organization."
      onEnabled={() => setIsOpen(true)}
    >
      {({ openDialog }) => (
        <Popover
          open={isOpen}
          onOpenChange={(open) => {
            if (open && !organization?.aiFeaturesEnabled) {
              openDialog("ai_filters");
              return;
            }
            setIsOpen(open);
          }}
        >
          <Tooltip label="Filter with AI">
            {({ getTriggerProps }) => (
              <PopoverTrigger asChild>
                <Button
                  {...getTriggerProps()}
                  variant="ghost"
                  size="icon"
                  className="h-8 w-8"
                >
                  <WandSparkles size="base" color="default" />
                </Button>
              </PopoverTrigger>
            )}
          </Tooltip>
          <PopoverContent align="center" className="w-[400px]">
            <DataTableAIFilters
              onFiltersGenerated={(filters) => {
                onFiltersGenerated(filters);
                setIsOpen(false);
              }}
            />
          </PopoverContent>
        </Popover>
      )}
    </EnableAiFeaturesDialogController>
  );
}
